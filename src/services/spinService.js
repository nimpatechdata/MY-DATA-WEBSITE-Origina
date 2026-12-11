const crypto = require("crypto");
const supabase = require("./supabaseClient");
const orders = require("../store/orders");
const { readSiteSettings, writeSiteSettingsKey } = require("../store/siteConfig");

const SPIN_TABLE = "storefront_spins";
const CONFIG_KEY = "spinAndWin";
const MIN_PAID_ORDERS = 5;
const TIMEZONE = "Africa/Accra";
const PRIZE_IDS = ["1gb", "2gb", "3gb"];
const LOSS = "none";
// Statuses that mean the customer has paid for an order.
const PAID_STATUSES = new Set([
  "processing",
  "paid",
  "paid_awaiting_delivery",
  "delivery_review",
  "delivered",
  "delivery_failed"
]);

// Wheel segment order is fixed on the storefront: 1GB, 2GB, 3GB, Try Again Later.
const WHEEL = [
  { id: "1gb", label: "1GB" },
  { id: "2gb", label: "2GB" },
  { id: "3gb", label: "3GB" },
  { id: LOSS, label: "Try Again Later" }
];

function httpError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

// Calendar day in Ghana, so "today" resets at Accra midnight regardless of server timezone.
function dayKey(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function normalizeCap(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number >= 0 ? number : null;
}

// With no saved config yet, Spin & Win is active with every prize tier open and no caps.
const DEFAULT_SPIN_CONFIG = {
  enabled: true,
  dailyWinCap: null,
  prizes: { "1gb": { enabled: true }, "2gb": { enabled: true }, "3gb": { enabled: true } }
};

function normalizeSpinConfig(input = null) {
  if (!input || typeof input !== "object") input = DEFAULT_SPIN_CONFIG;
  const prizes = {};
  for (const id of PRIZE_IDS) {
    const prize = input.prizes?.[id] || {};
    prizes[id] = { enabled: Boolean(prize.enabled), dailyCap: normalizeCap(prize.dailyCap) };
  }
  return {
    enabled: Boolean(input.enabled),
    dailyWinCap: normalizeCap(input.dailyWinCap),
    prizes
  };
}

// Picks the outcome for one spin. Every spin lands on LOSS unless a prize is open,
// under its own daily cap, and the overall daily win cap has not been reached.
function pickPrize(config, todayWins, random = Math.random) {
  if (!config.enabled) return LOSS;
  const totalWins = PRIZE_IDS.reduce((sum, id) => sum + (todayWins[id] || 0), 0);
  if (config.dailyWinCap !== null && totalWins >= config.dailyWinCap) return LOSS;

  const open = PRIZE_IDS.filter((id) => {
    const prize = config.prizes[id];
    if (!prize?.enabled) return false;
    return prize.dailyCap === null || (todayWins[id] || 0) < prize.dailyCap;
  });
  if (!open.length) return LOSS;

  // Losing is one of the candidate outcomes, so open prizes are not guaranteed.
  const candidates = [...open, LOSS];
  const index = Math.min(candidates.length - 1, Math.floor(random() * candidates.length));
  return candidates[index];
}

function labelFor(prizeId) {
  return WHEEL.find((segment) => segment.id === prizeId)?.label || "Try Again Later";
}

function countPaidOrdersToday(allOrders, customer, today) {
  return allOrders.filter((order) => {
    if (!PAID_STATUSES.has(order.status)) return false;
    if (dayKey(new Date(order.createdAt)) !== today) return false;
    const owned = (order.accountUserId && order.accountUserId === customer.id) ||
      (customer.email && String(order.accountEmail || "").toLowerCase() === customer.email);
    return Boolean(owned);
  }).length;
}

async function todayWinCounts(today) {
  const { data, error } = await supabase
    .getAdminClient()
    .from(SPIN_TABLE)
    .select("prize")
    .eq("spin_date", today)
    .in("prize", PRIZE_IDS);
  if (error) throw error;
  return (data || []).reduce((counts, row) => {
    counts[row.prize] = (counts[row.prize] || 0) + 1;
    return counts;
  }, {});
}

async function findTodaySpin(customerId, today) {
  const { data, error } = await supabase
    .getAdminClient()
    .from(SPIN_TABLE)
    .select("*")
    .eq("customer_user_id", customerId)
    .eq("spin_date", today)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

function publicConfig(config) {
  return {
    enabled: config.enabled,
    minPaidOrders: MIN_PAID_ORDERS,
    wheel: WHEEL
  };
}

async function getSpinStatus(customer) {
  const config = normalizeSpinConfig((await readSiteSettings())[CONFIG_KEY]);
  const today = dayKey();
  const [allOrders, todaySpin] = await Promise.all([
    orders.listOrders(),
    findTodaySpin(customer.id, today)
  ]);
  const paidToday = countPaidOrdersToday(allOrders, customer, today);
  return {
    ...publicConfig(config),
    day: today,
    paidOrdersToday: paidToday,
    unlocked: config.enabled && paidToday >= MIN_PAID_ORDERS && !todaySpin,
    spunToday: Boolean(todaySpin),
    todayPrize: todaySpin ? { id: todaySpin.prize, label: todaySpin.prize_label } : null
  };
}

async function spin(customer) {
  const config = normalizeSpinConfig((await readSiteSettings())[CONFIG_KEY]);
  if (!config.enabled) throw httpError("Spin & Win is closed right now.", 403);

  const today = dayKey();
  const allOrders = await orders.listOrders();
  const paidToday = countPaidOrdersToday(allOrders, customer, today);
  if (paidToday < MIN_PAID_ORDERS) {
    throw httpError(`Complete ${MIN_PAID_ORDERS} paid orders today to unlock a spin. You have ${paidToday}.`, 403);
  }

  // One spin per customer per Accra day. The unique index makes this a true claim,
  // so two simultaneous requests cannot both spin.
  const { data: claim, error: claimError } = await supabase
    .getAdminClient()
    .from(SPIN_TABLE)
    .insert({
      id: crypto.randomUUID(),
      customer_user_id: customer.id,
      customer_email: customer.email || null,
      customer_name: customer.name || null,
      spin_date: today,
      paid_order_count: paidToday,
      prize: "pending",
      prize_label: "Pending"
    })
    .select("*")
    .single();
  if (claimError) {
    if (claimError.code === "23505") throw httpError("You have already used today's spin. Come back tomorrow.", 409);
    throw claimError;
  }

  try {
    const wins = await todayWinCounts(today);
    const prize = pickPrize(config, wins);
    const label = labelFor(prize);
    const { data: finished, error } = await supabase
      .getAdminClient()
      .from(SPIN_TABLE)
      .update({ prize, prize_label: label, claimed: false })
      .eq("id", claim.id)
      .select("*")
      .single();
    if (error) throw error;
    return {
      prize: { id: prize, label },
      segment: WHEEL.findIndex((segment) => segment.id === prize),
      day: today,
      spinId: finished.id
    };
  } catch (error) {
    // Do not burn the day's spin on an internal failure.
    await supabase.getAdminClient().from(SPIN_TABLE).delete().eq("id", claim.id);
    throw error;
  }
}

async function getAdminSpinData() {
  const config = normalizeSpinConfig((await readSiteSettings())[CONFIG_KEY]);
  const today = dayKey();
  const [{ data: history, error }, wins] = await Promise.all([
    supabase.getAdminClient()
      .from(SPIN_TABLE)
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200),
    todayWinCounts(today)
  ]);
  if (error) throw error;
  return {
    config,
    today: { day: today, wins, totalWins: Object.values(wins).reduce((sum, value) => sum + value, 0) },
    history: (history || []).map((row) => ({
      id: row.id,
      day: row.spin_date,
      customerName: row.customer_name,
      customerEmail: row.customer_email,
      paidOrderCount: row.paid_order_count,
      prize: row.prize,
      prizeLabel: row.prize_label,
      claimed: Boolean(row.claimed),
      createdAt: row.created_at
    }))
  };
}

async function saveAdminSpinConfig(input) {
  const config = normalizeSpinConfig(input);
  await writeSiteSettingsKey(CONFIG_KEY, config);
  return config;
}

async function setSpinClaimed(spinId, claimed) {
  const { data, error } = await supabase
    .getAdminClient()
    .from(SPIN_TABLE)
    .update({ claimed: Boolean(claimed) })
    .eq("id", spinId)
    .select("id, claimed")
    .maybeSingle();
  if (error) throw error;
  return data;
}

module.exports = {
  MIN_PAID_ORDERS,
  WHEEL,
  LOSS,
  dayKey,
  normalizeSpinConfig,
  pickPrize,
  countPaidOrdersToday,
  getSpinStatus,
  spin,
  getAdminSpinData,
  saveAdminSpinConfig,
  setSpinClaimed
};
