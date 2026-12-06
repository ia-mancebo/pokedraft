/* Draft Nacional Dobles — app real.
   Frontend estático, Supabase como única fuente de verdad. */

/* --------------------------------------------------------------------------
   Utilidades
   -------------------------------------------------------------------------- */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const STORAGE = {
  favorites: "dnd:favorites:v1",
  favoriteSort: "dnd:favorites-sort:v1",
  identity: "dnd:identity:v1",
  invite: "dnd:invite:v1",
};

const STATUS_LABEL = {
  registration: "Inscripción",
  draft: "En curso",
  final: "Finalizada",
  archived: "Archivada",
};

const FAVORITE_SORTS = {
  manual: "Manual",
  price: "Puntos",
  name: "Alfabético",
};

const LIST_SORTS = {
  default: "Orden de la liga",
  "price-desc": "Puntos: más caros",
  "price-asc": "Puntos: más baratos",
  "name-asc": "Nombre: A–Z",
  "name-desc": "Nombre: Z–A",
};

const PRICE_FILTERS = {
  all: { label: "Cualquier precio", test: () => true },
  "1-10": { label: "1–10 pts", test: (price) => price >= 1 && price <= 10 },
  "11-20": { label: "11–20 pts", test: (price) => price >= 11 && price <= 20 },
  "21-30": { label: "21–30 pts", test: (price) => price >= 21 && price <= 30 },
  "31-45": { label: "31–45 pts", test: (price) => price >= 31 && price <= 45 },
  "46+": { label: "46+ pts", test: (price) => price >= 46 },
};

const CONFIG = window.DRAFT_CONFIG || {};
const CONFIG_URL = typeof CONFIG.supabaseUrl === "string" ? CONFIG.supabaseUrl : "";
const CONFIGURED = Boolean(
  CONFIG_URL
  && (CONFIG_URL.startsWith("https://") || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(CONFIG_URL))
  && !CONFIG_URL.includes("TU-PROYECTO")
  && typeof CONFIG.supabaseAnonKey === "string"
  && CONFIG.supabaseAnonKey.length > 20
  && !CONFIG.supabaseAnonKey.includes("TU-PUBLISHABLE"),
);

const S = {
  catalog: null,
  typeById: new Map(),
  masterEntries: [],
  league: null,
  recommendedMaxParticipants: null,
  token: null,
  entries: [],
  participants: [],
  order: [],
  picks: [],
  queue: [],
  history: [],
  archivedList: null,
  identityMembership: null,
  inviteInfo: null,
  identity: null,
  inviteToken: null,
  recoverSecret: "",
  session: null,
  isAdmin: false,
  isArchiveView: false,
  view: "draft",
  archiveId: null,
  ready: false,
  error: null,
  notice: null,
  online: true,
  filters: {
    query: "",
    availability: "available",
    mega: "all",
    price: "all",
    types: [],
    favoritesOnly: false,
    sort: "default",
  },
  favorites: [],
  favoriteSort: "manual",
  favoriteWarning: false,
  limit: 60,
  filterDeckOpen: false,
  modalOnClose: null,
  lastFocus: null,
  modalKind: null,
  editor: null,
  lastPickRequest: null,
  pickSubmitting: false,
  adminTab: "league",
  listQuery: "",
  listFilter: "all",
  listForm: null,
  pickerQuery: "",
  masterHistory: [],
  datasetMeta: null,
};

let supabase = null;
let searchTimer = 0;
let listSearchTimer = 0;
let favDrag = null;
let refreshRunning = false;
let refreshQueued = false;
let realtimeTimer = 0;
let channel = null;
let channelLeagueId = null;

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[character]));
}

function normalizeSearch(value) {
  return String(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function normalizeName(value) {
  return String(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function cleanName(value) {
  return String(value)
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function plural(number, singular, pluralWord) {
  return `${number} ${number === 1 ? singular : pluralWord}`;
}

function randomUUID() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
}

function icon(name, className = "") {
  return `<svg class="icon${className ? ` ${className}` : ""}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function formatAgo(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  const minutes = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
  if (minutes < 1) return "ahora";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.round(hours / 24);
  return `hace ${days} d`;
}

function formatDate(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" });
}

function storageGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch (error) {
    return null;
  }
}

function storageSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (error) {
    return false;
  }
}

function storageRemove(key) {
  try {
    window.localStorage.removeItem(key);
  } catch (error) {
    /* sin almacenamiento */
  }
}

function loadFavorites() {
  const raw = storageGet(STORAGE.favorites);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((value) => typeof value === "string") : [];
  } catch (error) {
    return [];
  }
}

function loadFavoriteSort() {
  const raw = storageGet(STORAGE.favoriteSort);
  return Object.hasOwn(FAVORITE_SORTS, raw) ? raw : "manual";
}

function loadIdentity() {
  const raw = storageGet(STORAGE.identity);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed
      && typeof parsed.leagueId === "string"
      && typeof parsed.participantId === "string"
      && typeof parsed.secret === "string"
    ) {
      return parsed;
    }
  } catch (error) {
    /* identidad corrupta */
  }
  return null;
}

function saveIdentity(identity) {
  S.identity = identity;
  if (identity) storageSet(STORAGE.identity, JSON.stringify(identity));
  else storageRemove(STORAGE.identity);
}

function commitFavorites() {
  if (!storageSet(STORAGE.favorites, JSON.stringify(S.favorites))) {
    S.favoriteWarning = true;
  }
}

function commitFavoriteSort() {
  storageSet(STORAGE.favoriteSort, S.favoriteSort);
}

function settings() {
  if (S.league) {
    return {
      rounds: S.league.rounds,
      budget: S.league.budget,
      minSpend: S.league.minSpend,
      maxParticipants: S.league.maxParticipants,
      recommendedMaxParticipants: S.recommendedMaxParticipants,
    };
  }
  return {
    rounds: 10,
    budget: null,
    minSpend: null,
    maxParticipants: null,
    recommendedMaxParticipants: null,
  };
}

function budgetRangeLabel(config) {
  if (!config || config.budget === null || config.budget === undefined) return "—";
  if (config.minSpend === null || config.minSpend === undefined) return `${config.budget} pts`;
  return `${config.minSpend}–${config.budget} pts`;
}

function minimumLabel(config) {
  if (!config || config.minSpend === null || config.minSpend === undefined) return "sin mínimo";
  return `${config.minSpend} pts`;
}

function budgetIsOk(spent, config) {
  if (!config || config.budget === null || config.budget === undefined) return true;
  if (spent > config.budget) return false;
  if (config.minSpend === null || config.minSpend === undefined) return true;
  return spent >= config.minSpend;
}

async function fetchRecommendedMax({ budget, minSpend = null, rounds, leagueId = null }) {
  if (!supabase) return null;
  if (!Number.isInteger(budget) || budget <= 0) return null;
  if (!Number.isInteger(rounds) || rounds <= 0) return null;
  const min = minSpend === null || minSpend === undefined || minSpend === 0 ? null : minSpend;
  try {
    const { data, error } = await supabase.rpc("recommended_max_participants", {
      p_budget: budget,
      p_min_spend: min,
      p_rounds: rounds,
      p_league_id: leagueId,
    });
    if (error) return null;
    const value = Number(data);
    return Number.isInteger(value) ? value : null;
  } catch (error) {
    return null;
  }
}

function participantInitial(name) {
  return (String(name || "?").trim()[0] || "?").toUpperCase();
}

function typeStyle(typeId) {
  const type = S.typeById.get(typeId);
  return type ? `--type:${type.color};--type-ink:${type.ink}` : "";
}

function typeTag(typeId, solid = false) {
  const type = S.typeById.get(typeId);
  if (!type) return "";
  return `<span class="type-tag${solid ? " type-tag--solid" : ""}" style="${typeStyle(typeId)}">${escapeHTML(type.name)}</span>`;
}

function typeDots(entry) {
  return entry.types.map((typeId) => {
    const type = S.typeById.get(typeId);
    return `<i class="roster__type" style="--type:${type ? type.color : "#999"}" title="${escapeHTML(type ? type.name : typeId)}"></i>`;
  }).join("");
}

function spriteStyle(entry) {
  const first = S.typeById.get(entry.types[0]);
  const second = S.typeById.get(entry.types[1] || entry.types[0]);
  return `--type-a:${first ? first.color : "#999"};--type-b:${second ? second.color : "#999"}`;
}

function entrySprite(entry, { className = "", decorative = false } = {}) {
  const classes = `sprite-disc${entry.isMega ? " sprite-disc--mega" : ""}${entry.sprite ? "" : " sprite-disc--missing"}${className ? ` ${className}` : ""}`;
  const initial = entry.name.replace(/[^A-Za-z0-9]/g, "").slice(0, 1).toUpperCase() || "?";
  if (!entry.sprite) {
    return `<span class="${classes}" style="${spriteStyle(entry)}" data-initial="${escapeHTML(initial)}"${decorative ? ' aria-hidden="true"' : ""}></span>`;
  }
  return `<span class="${classes}" style="${spriteStyle(entry)}" data-initial="${escapeHTML(initial)}"><img src="${escapeHTML(entry.sprite)}" alt="" width="39" height="39" loading="lazy" decoding="async"></span>`;
}

function entrySpriteButton(entry) {
  const classes = `entry__sprite sprite-disc${entry.isMega ? " sprite-disc--mega" : ""}${entry.sprite ? "" : " sprite-disc--missing"}`;
  const initial = entry.name.replace(/[^A-Za-z0-9]/g, "").slice(0, 1).toUpperCase() || "?";
  return `<button class="${classes}" style="${spriteStyle(entry)}" type="button" data-action="detail" data-id="${escapeHTML(entry.id)}" aria-label="Ver ficha de ${escapeHTML(entry.name)}" data-initial="${escapeHTML(initial)}">${entry.sprite ? `<img src="${escapeHTML(entry.sprite)}" alt="" width="39" height="39" loading="lazy" decoding="async">` : ""}</button>`;
}

function recentSprite(entry) {
  if (!entry.sprite) return entrySprite(entry, { className: "recent-sprite" });
  return `<img src="${escapeHTML(entry.sprite)}" alt="" width="28" height="28" loading="lazy" decoding="async">`;
}

function typeNames(entry) {
  return entry.types.map((typeId) => S.typeById.get(typeId)?.name || typeId).join(" y ");
}

/* --------------------------------------------------------------------------
   Carga y normalización
   -------------------------------------------------------------------------- */

async function loadCatalog() {
  const response = await fetch("data/pokedex.json", { cache: "no-cache" });
  if (!response.ok) throw new Error(`No se pudo cargar data/pokedex.json (${response.status}).`);
  const catalog = await response.json();
  S.catalog = catalog;
  S.typeById = new Map(catalog.types.map((type) => [type.id, type]));
}

async function loadMasterEntries() {
  if (!supabase) return;
  const result = await supabase
    .from("entries")
    .select("*")
    .order("entry_order");
  if (result.error) throw result.error;
  S.masterEntries = result.data.map(normalizeMasterEntry);

  if (S.isAdmin) {
    const [historyResult, metaResult] = await Promise.all([
      supabase
        .from("entry_history")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(20),
      supabase
        .from("dataset_meta")
        .select("*")
        .limit(1)
        .maybeSingle(),
    ]);
    S.masterHistory = historyResult.error
      ? []
      : historyResult.data.map((row) => ({
        id: row.id,
        entryId: row.entry_id,
        action: row.action,
        summary: row.summary,
        detail: row.detail,
        createdAt: row.created_at,
      }));
    S.datasetMeta = metaResult.error ? null : metaResult.data;
  } else {
    S.masterHistory = [];
    S.datasetMeta = null;
  }

  if (!S.league) S.entries = activeMasterEntries();

  if (S.listForm && S.listForm.source === "league" && S.listForm.mode === "edit") {
    const master = masterEntryById(S.listForm.entryId);
    S.listForm.masterRetired = Boolean(master?.retiredAt);
    S.listForm.masterMissing = !master;
    S.listForm.retiredAt = master?.retiredAt || null;
    if (S.listForm.masterRetired || S.listForm.masterMissing) S.listForm.saveToMaster = false;
  } else if (S.listForm && S.listForm.source === "master" && S.listForm.mode === "edit") {
    S.listForm.retiredAt = masterEntryById(S.listForm.entryId)?.retiredAt || null;
  }
}

function activeMasterEntries() {
  return S.masterEntries.filter((entry) => !entry.retiredAt);
}

function retiredMasterEntries() {
  return S.masterEntries.filter((entry) => Boolean(entry.retiredAt));
}

function masterEntryById(entryId) {
  return S.masterEntries.find((entry) => entry.id === entryId) || null;
}

function masterCounts() {
  const active = activeMasterEntries();
  return {
    entryCount: active.length,
    megaCount: active.filter((entry) => entry.isMega).length,
    retiredCount: S.masterEntries.length - active.length,
  };
}

function normalizeMasterEntry(entry) {
  const styleSets = Array.isArray(entry.typeSets)
    ? entry.typeSets
    : Array.isArray(entry.type_sets)
      ? entry.type_sets
      : [];
  const typeSets = styleSets.length
    ? styleSets.map((typeSet) => typeSet.types)
    : [entry.types];
  const name = entry.name;
  const aliases = entry.aliases || [];
  const isMega = Boolean(entry.isMega ?? entry.is_mega);
  const baseSpecies = entry.baseSpecies ?? entry.base_species ?? name;
  return {
    id: entry.id,
    leagueEntryId: null,
    name,
    order: entry.order ?? entry.entry_order,
    price: entry.price,
    types: entry.types,
    typeSets,
    styleSets,
    isMega,
    baseSpecies,
    aliases,
    sprite: entry.sprite || "",
    spriteApproximate: Boolean(entry.spriteApproximate ?? entry.sprite_approximate),
    retiredAt: entry.retiredAt ?? entry.retired_at ?? null,
    createdAt: entry.createdAt ?? entry.created_at ?? null,
    updatedAt: entry.updatedAt ?? entry.updated_at ?? null,
    haystack: buildHaystack({
      name,
      aliases,
      types: entry.types,
      typeSets,
      isMega,
      baseSpecies,
    }),
  };
}

function normalizeLeagueEntry(entry) {
  const typeSetsLabeled = Array.isArray(entry.type_sets) ? entry.type_sets : [];
  const typeSets = typeSetsLabeled.length
    ? typeSetsLabeled.map((typeSet) => typeSet.types)
    : [entry.types];
  return {
    id: entry.entry_id,
    leagueEntryId: entry.id,
    name: entry.name,
    order: entry.entry_order,
    price: entry.price,
    types: entry.types,
    typeSets,
    styleSets: typeSetsLabeled,
    isMega: entry.is_mega,
    baseSpecies: entry.base_species,
    aliases: entry.aliases || [],
    sprite: entry.sprite,
    spriteApproximate: Boolean(entry.sprite_approximate),
    haystack: buildHaystack({
      name: entry.name,
      aliases: entry.aliases || [],
      types: entry.types,
      typeSets,
      isMega: entry.is_mega,
      baseSpecies: entry.base_species,
    }),
  };
}

function buildHaystack(entry) {
  const typeIds = new Set(entry.types || []);
  for (const typeSet of entry.typeSets || []) {
    for (const typeId of typeSet) typeIds.add(typeId);
  }
  const names = [...typeIds].map((typeId) => S.typeById.get(typeId)?.name || "");
  return normalizeSearch([
    entry.name,
    ...(entry.aliases || []),
    ...names,
    entry.isMega ? "mega" : "",
    entry.baseSpecies || "",
  ].join(" "));
}

function normalizeLeague(row) {
  return {
    id: row.id,
    name: row.name,
    season: row.season,
    status: row.status,
    phase: row.phase,
    paused: row.paused,
    rounds: row.rounds,
    budget: row.budget,
    minSpend: row.min_spend,
    maxParticipants: row.max_participants,
    dataVersion: row.data_version,
    currentPickNumber: row.current_pick_number,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    archivedAt: row.archived_at,
  };
}

async function fetchBundle(league) {
  const [entriesResult, participantsResult, orderResult, picksResult, queueResult, historyResult] = await Promise.all([
    supabase.from("league_entries").select("*").eq("league_id", league.id).order("entry_order"),
    supabase.from("participants").select("*").eq("league_id", league.id).order("created_at"),
    supabase.from("league_order").select("*").eq("league_id", league.id).order("pick_number"),
    supabase.from("picks").select("*").eq("league_id", league.id).order("created_at"),
    supabase.from("penalty_queue").select("*").eq("league_id", league.id).order("slot"),
    supabase.from("history").select("*").eq("league_id", league.id).order("created_at", { ascending: false }).limit(20),
  ]);

  for (const result of [entriesResult, participantsResult, orderResult, picksResult, queueResult, historyResult]) {
    if (result.error) throw result.error;
  }

  const entries = entriesResult.data.map(normalizeLeagueEntry);
  const entryByLeagueId = new Map(entries.map((entry) => [entry.leagueEntryId, entry]));

  return {
    entries,
    participants: participantsResult.data.map((participant) => ({
      id: participant.id,
      leagueId: participant.league_id,
      name: participant.name,
      nameKey: participant.name_key,
      color: participant.color,
      penaltyPicks: participant.penalty_picks,
      createdAt: participant.created_at,
    })),
    order: orderResult.data.map((slot) => ({
      pickNumber: slot.pick_number,
      round: slot.round,
      participantId: slot.participant_id,
    })),
    picks: picksResult.data.map((pick) => ({
      id: pick.id,
      leagueEntryId: pick.league_entry_id,
      entryId: entryByLeagueId.get(pick.league_entry_id)?.id || null,
      participantId: pick.participant_id,
      pickNumber: pick.pick_number,
      round: pick.round,
      kind: pick.kind,
      price: pick.price,
      createdBy: pick.created_by,
      createdAt: pick.created_at,
    })),
    queue: queueResult.data.map((row) => ({
      id: row.id,
      slot: row.slot,
      penaltyRound: row.penalty_round,
      participantId: row.participant_id,
      consumedPickId: row.consumed_pick_id,
    })),
    history: historyResult.data.map((item) => ({
      id: item.id,
      kind: item.kind,
      text: item.text,
      detail: item.detail,
      createdAt: item.created_at,
    })),
  };
}

function clearLeagueData() {
  S.league = null;
  S.recommendedMaxParticipants = null;
  S.token = null;
  S.entries = activeMasterEntries();
  S.participants = [];
  S.order = [];
  S.picks = [];
  S.queue = [];
  S.history = [];
  S.inviteInfo = null;
  S.identityMembership = null;
  S.isArchiveView = false;
  if (S.listForm?.source === "league") S.listForm = null;
}

async function loadActiveLeague() {
  if (!supabase) return;
  const result = await supabase
    .from("leagues")
    .select("*")
    .neq("status", "archived")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) {
    clearLeagueData();
    return;
  }
  const league = normalizeLeague(result.data);
  const bundle = await fetchBundle(league);
  S.league = league;
  S.recommendedMaxParticipants = null;
  Object.assign(S, bundle);
  S.isArchiveView = false;
  S.token = null;
  S.inviteInfo = null;

  if (S.listForm?.source === "league") {
    S.listForm.readonly = league.status !== "registration";
    if (S.listForm.readonly) S.listForm.saveToMaster = false;
  }

  if (S.isAdmin) {
    const [recommended, tokenResult] = await Promise.all([
      fetchRecommendedMax({
        budget: league.budget,
        minSpend: league.minSpend,
        rounds: league.rounds,
        leagueId: league.id,
      }),
      supabase
        .from("league_invite_tokens")
        .select("token")
        .eq("league_id", league.id)
        .maybeSingle(),
    ]);
    S.recommendedMaxParticipants = recommended;
    if (!tokenResult.error) S.token = tokenResult.data?.token || null;
  }

  if (league.status === "registration" && S.inviteToken) {
    const invite = await supabase.rpc("inspect_invite", { p_token: S.inviteToken });
    S.inviteInfo = invite.error ? { valid: false } : invite.data;
  } else if (league.status === "registration") {
    S.inviteInfo = null;
  }
}

async function loadArchivedLeague(id) {
  const result = await supabase
    .from("leagues")
    .select("*")
    .eq("id", id)
    .eq("status", "archived")
    .maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) {
    throw new Error("Esa liga archivada no existe o ya no está disponible.");
  }
  const league = normalizeLeague(result.data);
  const bundle = await fetchBundle(league);
  S.league = league;
  S.recommendedMaxParticipants = null;
  Object.assign(S, bundle);
  S.isArchiveView = true;
  S.token = null;
  S.inviteInfo = null;
}

async function loadArchivedList() {
  const result = await supabase
    .from("leagues")
    .select("*")
    .eq("status", "archived")
    .order("archived_at", { ascending: false });
  if (result.error) throw result.error;
  S.archivedList = result.data.map(normalizeLeague);
  S.identityMembership = null;
  if (S.identity) {
    const leagueResult = await supabase
      .from("leagues")
      .select("id,name,status")
      .eq("id", S.identity.leagueId)
      .maybeSingle();
    if (!leagueResult.error && leagueResult.data) {
      const participants = await supabase
        .from("participants")
        .select("id,name")
        .eq("league_id", leagueResult.data.id)
        .eq("id", S.identity.participantId);
      if (!participants.error) {
        const participant = (participants.data || [])
          .find((item) => item.id === S.identity.participantId);
        if (participant) {
          S.identityMembership = {
            league: normalizeLeague(leagueResult.data),
            participant,
          };
        }
      }
    }
  }
}

async function refreshAuth() {
  if (!supabase) return;
  try {
    const { data } = await supabase.auth.getSession();
    S.session = data?.session || null;
    if (!S.session) {
      S.isAdmin = false;
      return;
    }
    const adminResult = await supabase
      .from("admins")
      .select("user_id")
      .eq("user_id", S.session.user.id)
      .maybeSingle();
    S.isAdmin = !adminResult.error && Boolean(adminResult.data);
  } catch (error) {
    S.isAdmin = false;
  }
}

function reconcileIdentity() {
  if (S.isArchiveView || !S.league || !S.identity) return;
  if (S.identity.leagueId !== S.league.id) return;
  if (S.participants.some((participant) => participant.id === S.identity.participantId)) return;
  saveIdentity(null);
  S.notice = "Tu plaza ya no existe en esta liga. Pide un enlace nuevo al admin si quieres volver a entrar.";
}

async function refresh() {
  if (!supabase) {
    if (S.error) renderErrorPage(S.error);
    else render();
    return;
  }
  if (refreshRunning) {
    refreshQueued = true;
    return;
  }
  refreshRunning = true;
  try {
    do {
      refreshQueued = false;
      await doRefresh();
    } while (refreshQueued);
  } catch (error) {
    S.error = error;
    renderErrorPage(error);
  } finally {
    refreshRunning = false;
  }
}

async function doRefresh() {
  if (!supabase) return;
  const route = parseRoute();
  S.view = route.view;
  S.archiveId = route.id || null;
  S.notice = null;
  S.identityMembership = null;

  if (route.view === "archive" && route.id) {
    await loadArchivedLeague(route.id);
  } else if (route.view === "archive") {
    clearLeagueData();
    await loadArchivedList();
  } else {
    S.archivedList = S.archivedList || null;
    await loadActiveLeague();
  }

  if (route.view === "admin" || route.view === "rules" || !S.league || !S.masterEntries.length) {
    try {
      await loadMasterEntries();
    } catch (error) {
      if (!S.masterEntries.length) throw error;
      S.notice = "No se pudo actualizar la lista maestra; se muestra la última copia.";
    }
    if (!S.league) S.entries = activeMasterEntries();
  }

  reconcileIdentity();
  S.error = null;
  S.ready = true;
  render();
  await syncRealtime().catch(() => {
    S.online = false;
  });
}

/* --------------------------------------------------------------------------
   Estado derivado
   -------------------------------------------------------------------------- */

function getParticipant(participantId) {
  return S.participants.find((participant) => participant.id === participantId)
    || { id: participantId, name: "Sin nombre", color: "#7b877f" };
}

function getEntry(entryId) {
  return S.entries.find((entry) => entry.id === entryId) || null;
}

function getLeagueEntry(leagueEntryId) {
  return S.entries.find((entry) => entry.leagueEntryId === leagueEntryId) || null;
}

function getEntryPick(entryId) {
  return S.picks.find((pick) => pick.entryId === entryId) || null;
}

function draftPicks() {
  return S.picks.filter((pick) => pick.kind !== "edit");
}

function getPickByNumber() {
  const map = new Map();
  for (const pick of S.picks) {
    if (pick.pickNumber !== null) map.set(pick.pickNumber, pick);
  }
  return map;
}

function getTeam(participantId) {
  const participant = getParticipant(participantId);
  const picks = S.picks
    .filter((pick) => pick.participantId === participantId)
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .map((pick) => ({ ...pick, entry: getLeagueEntry(pick.leagueEntryId) }))
    .filter((pick) => Boolean(pick.entry));
  const spent = picks.reduce((sum, pick) => sum + pick.price, 0);
  const budget = settings().budget;
  return {
    participant,
    picks,
    spent,
    count: picks.length,
    remaining: budget === null || budget === undefined ? null : budget - spent,
    megaCount: picks.filter((pick) => pick.entry.isMega).length,
  };
}

function getTeams() {
  return S.participants.map((participant) => getTeam(participant.id));
}

function teamIsValid(team) {
  const config = settings();
  return team.count === config.rounds && budgetIsOk(team.spent, config);
}

function getCurrentTurn() {
  if (!S.league || S.league.status !== "draft") return null;
  if (S.league.phase === "penalty") {
    const row = S.queue.find((item) => !item.consumedPickId);
    if (!row) return null;
    return {
      participantId: row.participantId,
      pickNumber: null,
      round: row.penaltyRound,
      kind: "penalty",
      queueId: row.id,
    };
  }
  const slot = S.order.find((item) => item.pickNumber === S.league.currentPickNumber);
  if (!slot) return null;
  return {
    participantId: slot.participantId,
    pickNumber: slot.pickNumber,
    round: slot.round,
    kind: "normal",
  };
}

function canPickNow() {
  if (!S.league || S.league.status !== "draft") return false;
  const turn = getCurrentTurn();
  if (!turn) return false;
  if (S.isAdmin) return true;
  if (S.league.paused) return false;
  if (!S.identity) return false;
  return S.identity.leagueId === S.league.id && S.identity.participantId === turn.participantId;
}

function isOwnParticipant(participantId) {
  return Boolean(S.identity && S.identity.leagueId === S.league?.id && S.identity.participantId === participantId);
}

function getFavoriteEntries() {
  return S.favorites.map((entryId) => getEntry(entryId)).filter(Boolean);
}

function getFavoriteTotal() {
  return getFavoriteEntries().reduce((sum, entry) => sum + entry.price, 0);
}

function favoriteTotalMarkup() {
  return `<span class="fav-total" title="Precio total de todos tus favoritos">Total <strong>${getFavoriteTotal()}</strong> pts</span>`;
}

function favoriteSortMarkup() {
  return `
    <label class="fav-sort">
      <span>Orden</span>
      <select data-fav-sort aria-label="Ordenar favoritos">
        ${Object.entries(FAVORITE_SORTS).map(([value, label]) => `<option value="${value}"${S.favoriteSort === value ? " selected" : ""}>${escapeHTML(label)}</option>`).join("")}
      </select>
    </label>
  `;
}

function sortFavoriteEntries(entries) {
  const sorted = [...entries];
  if (S.favoriteSort === "price") {
    return sorted.sort((a, b) => (b.price - a.price) || a.name.localeCompare(b.name, "es"));
  }
  if (S.favoriteSort === "name") {
    return sorted.sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true, sensitivity: "base" }));
  }
  return entries;
}

function typeMatchCount(entry) {
  if (S.filters.types.length < 2) return 1;
  const matched = new Set();
  entry.typeSets.forEach((typeSet) => {
    typeSet.forEach((typeId) => {
      if (S.filters.types.includes(typeId)) matched.add(typeId);
    });
  });
  return matched.size;
}

function getFilteredEntries() {
  const favoriteSet = new Set(S.favorites);
  const selectedTypes = S.filters.types;
  const query = normalizeSearch(S.filters.query);
  const priceTest = PRICE_FILTERS[S.filters.price] || PRICE_FILTERS.all;

  const filtered = S.entries.filter((entry) => {
    const picked = Boolean(getEntryPick(entry.id));
    const isFavorite = favoriteSet.has(entry.id);
    if (S.filters.availability === "available" && picked && !isFavorite) return false;
    if (S.filters.availability === "picked" && !picked) return false;
    if (S.filters.favoritesOnly && !isFavorite) return false;
    if (S.filters.mega === "only" && !entry.isMega) return false;
    if (S.filters.mega === "exclude" && entry.isMega) return false;
    if (!priceTest.test(entry.price)) return false;
    if (query && !entry.haystack.includes(query)) return false;
    if (selectedTypes.length) {
      const matchesType = entry.typeSets.some((typeSet) => (
        typeSet.some((typeId) => selectedTypes.includes(typeId))
      ));
      if (!matchesType) return false;
    }
    return true;
  });

  const originalIndex = new Map(filtered.map((entry, index) => [entry.id, index]));
  const listSort = S.filters.sort || "default";

  if (listSort === "price-desc" || listSort === "price-asc") {
    const direction = listSort === "price-desc" ? -1 : 1;
    return [...filtered].sort((a, b) => (
      (a.price - b.price) * direction
      || originalIndex.get(a.id) - originalIndex.get(b.id)
    ));
  }

  if (listSort === "name-asc" || listSort === "name-desc") {
    const direction = listSort === "name-asc" ? 1 : -1;
    return [...filtered].sort((a, b) => (
      a.name.localeCompare(b.name, "es", { numeric: true, sensitivity: "base" }) * direction
      || originalIndex.get(a.id) - originalIndex.get(b.id)
    ));
  }

  if (selectedTypes.length < 2) {
    if (!query) return filtered;
    return [...filtered].sort((a, b) => {
      const exactA = normalizeSearch(a.name) === query ? 1 : 0;
      const exactB = normalizeSearch(b.name) === query ? 1 : 0;
      return (exactB - exactA) || (originalIndex.get(a.id) - originalIndex.get(b.id));
    });
  }

  return filtered
    .map((entry, index) => ({ entry, index, count: typeMatchCount(entry) }))
    .sort((a, b) => (b.count - a.count) || (a.index - b.index))
    .map((item) => item.entry);
}

function splitPool(entries) {
  const favoriteSet = new Set(S.favorites);
  const filteredIds = new Set(entries.map((entry) => entry.id));
  const favorites = sortFavoriteEntries(
    S.favorites
      .map((entryId) => getEntry(entryId))
      .filter((entry) => entry && filteredIds.has(entry.id)),
  );
  const rest = entries.filter((entry) => !favoriteSet.has(entry.id));
  return { favorites, rest };
}

function hasActiveFilters() {
  return Boolean(
    S.filters.query.trim()
    || S.filters.availability !== "available"
    || S.filters.mega !== "all"
    || S.filters.price !== "all"
    || S.filters.types.length
    || S.filters.favoritesOnly
  );
}

function activeFilterCount() {
  let count = 0;
  if (S.filters.query.trim()) count += 1;
  if (S.filters.availability !== "available") count += 1;
  if (S.filters.mega !== "all") count += 1;
  if (S.filters.price !== "all") count += 1;
  if (S.filters.types.length) count += 1;
  if (S.filters.favoritesOnly) count += 1;
  return count;
}

/* --------------------------------------------------------------------------
   Rutas y cabecera
   -------------------------------------------------------------------------- */

function parseRoute() {
  const raw = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  const parts = raw.split("/").filter(Boolean);
  const view = parts[0] || "draft";
  if (view === "archive" && parts[1]) return { view: "archive", id: parts[1] };
  if (["draft", "teams", "rules", "archive", "admin", "recover"].includes(view)) return { view, id: null };
  return { view: "draft", id: null };
}

function navigate(view) {
  const next = `#/${view}`;
  if (window.location.hash === next) {
    render();
  } else {
    window.location.hash = next;
  }
}

function updateHeader() {
  const nameNode = $("#league-name");
  const statusNode = $("#league-status");
  const archiveList = S.view === "archive" && !S.archiveId;

  if (nameNode) {
    if (archiveList) nameNode.textContent = "Archivo de ligas";
    else if (S.league) nameNode.textContent = S.league.name;
    else nameNode.textContent = "Sin liga activa";
  }

  if (statusNode) {
    const status = archiveList ? "archived" : S.league?.status;
    statusNode.textContent = archiveList ? "Archivadas" : (STATUS_LABEL[status] || "Sin liga");
    statusNode.className = `status-badge status-badge--${status || "registration"}`;
  }

  $$(".main-nav a").forEach((link) => {
    if (link.dataset.nav === S.view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });

  const adminLink = $("#nav-admin");
  if (adminLink) adminLink.hidden = !S.isAdmin;

  const chip = $("#identity-chip");
  if (chip) {
    let label = "";
    let title = "";
    if (S.view === "archive" && !S.archiveId) {
      if (S.identityMembership) {
        const membership = S.identityMembership;
        label = `${membership.participant.name} · tú`;
        title = membership.league.status === "archived"
          ? `Estás dentro de ${membership.league.name} (archivada).`
          : `Estás dentro como ${membership.participant.name} en ${membership.league.name}.`;
      }
    } else {
      const participant = S.league
        ? S.participants.find((item) => isOwnParticipant(item.id))
        : null;
      if (participant) {
        label = `${participant.name} · tú`;
        title = `Estás dentro como ${participant.name} en ${S.league.name}.`;
      }
    }
    chip.hidden = !label;
    chip.innerHTML = label
      ? `<span class="main-nav__identity-dot" aria-hidden="true"></span>${escapeHTML(label)}`
      : "";
    chip.title = title;
  }

  const leagueLabel = S.league
    ? S.league.name
    : S.view === "archive"
      ? "Archivo"
      : "Sin liga activa";
  document.title = `${S.catalog?.meta?.product || "Draft Nacional Dobles"} · ${leagueLabel}`;
}

function updateBanner() {
  const banner = $("#global-banner");
  if (!banner) return;

  let message = "";
  if (S.league && S.league.status === "draft" && S.league.paused) {
    message = `${icon("pause")} <span><strong>Draft pausado por el admin.</strong> Los participantes no pueden elegir; el admin puede corregir o reanudar.</span>`;
  } else if (!S.online) {
    message = `${icon("wifi-off")} <span><strong>Sin conexión en tiempo real.</strong> Recarga para ver los últimos cambios antes de elegir.</span>`;
  } else if (S.notice) {
    message = `${icon("info")} <span>${escapeHTML(S.notice)}</span>`;
  }

  banner.hidden = !message;
  banner.innerHTML = message;
}

/* --------------------------------------------------------------------------
   Render principal
   -------------------------------------------------------------------------- */

function render() {
  const main = $("#main");
  if (!main || !S.catalog) return;

  const active = document.activeElement;
  const restoreFocus = active
    && main.contains(active)
    && active.id
    ? {
      id: active.id,
      start: typeof active.selectionStart === "number" ? active.selectionStart : null,
      end: typeof active.selectionEnd === "number" ? active.selectionEnd : null,
    }
    : null;

  if (!CONFIGURED) {
    S.view = parseRoute().view;
    main.innerHTML = S.view === "rules" ? renderRulesPage() : renderSetupPage();
    updateHeader();
    updateBanner();
    return;
  }

  if (S.error && !S.ready) {
    renderErrorPage(S.error);
    return;
  }

  if (!S.ready) return;

  S.view = parseRoute().view;
  if (S.view === "rules") {
    main.innerHTML = renderRulesPage();
  } else if (S.view === "teams") {
    main.innerHTML = renderTeamsPage();
  } else if (S.view === "archive") {
    main.innerHTML = S.archiveId ? renderArchivedLeaguePage() : renderArchiveListPage();
  } else if (S.view === "admin") {
    main.innerHTML = S.isAdmin ? renderAdminPage() : renderLoginPage();
  } else if (S.view === "recover") {
    main.innerHTML = renderRecoverPage();
  } else if (!S.league) {
    main.innerHTML = renderNoLeaguePage();
  } else if (S.league.status === "registration") {
    main.innerHTML = renderRegistrationPage();
  } else {
    main.innerHTML = renderDraftPage();
  }

  updateHeader();
  updateBanner();
  updateFilterChrome();

  if (restoreFocus) {
    const node = document.getElementById(restoreFocus.id);
    if (node) {
      node.focus({ preventScroll: true });
      if (restoreFocus.start !== null && typeof node.setSelectionRange === "function") {
        try {
          node.setSelectionRange(restoreFocus.start, restoreFocus.end ?? restoreFocus.start);
        } catch (error) {
          /* algunos inputs no permiten selección */
        }
      }
    }
  }
}

function renderSetupPage() {
  return `
    <div class="setup-shell">
      <section class="setup-card">
        <p class="eyebrow"><span class="dot"></span>Configuración pendiente</p>
        <h1>Falta conectar Supabase.</h1>
        <p class="setup-card__lead">La app ya está lista, pero <code>config.js</code> todavía tiene los valores de ejemplo. Rellena la URL del proyecto y la publishable key; la configuración y el formato funcionan sin conexión, pero la lista y la liga necesitan la base de datos.</p>
        <ol class="setup-steps">
          <li><strong>Crea el proyecto</strong> en Supabase Free y aplica <code>supabase/migrations/0001_schema.sql</code>, <code>0002_rls.sql</code>, <code>0003_functions.sql</code>, <code>0004_realtime.sql</code>, <code>0005_recovery.sql</code>, <code>0006_master_list.sql</code>, <code>0007_master_rpcs.sql</code> y <code>supabase/seed.sql</code>.</li>
          <li><strong>Crea el usuario admin</strong> en Auth y añade su <code>user_id</code> a la tabla <code>admins</code>.</li>
          <li><strong>Rellena</strong> <code>config.js</code> con <code>supabaseUrl</code> y <code>supabaseAnonKey</code>. Nunca pongas la secret key.</li>
          <li><strong>Abre el panel</strong>, crea la liga y comparte el enlace de invitación.</li>
        </ol>
        <p class="form-hint">Los detalles de despliegue viven en el ticket 10. Los datos iniciales viven en <code>supabase/seed.sql</code>; <code>data/pokedex.json</code> es el catálogo de tipos y el snapshot de la lista.</p>
        <div class="setup-actions">
          <a class="btn btn--ghost" href="#/rules">Ver el formato</a>
          <a class="btn btn--ghost" href="#/draft">Volver al inicio</a>
        </div>
      </section>
    </div>
  `;
}

function renderErrorPage(error) {
  const main = $("#main");
  if (!main) return;
  const message = error instanceof Error ? error.message : String(error || "Error desconocido.");
  main.innerHTML = `
    <div class="setup-shell">
      <section class="setup-card setup-card--error">
        <p class="eyebrow"><span class="dot"></span>No se pudo cargar</p>
        <h1>La liga no responde.</h1>
        <p class="setup-card__lead">${escapeHTML(message)}</p>
        <p class="form-hint">Comprueba la conexión y que las migraciones estén aplicadas. Si el problema sigue, revisa la consola del navegador.</p>
        <div class="setup-actions">
          <button class="btn btn--primary" type="button" data-action="retry">${icon("refresh")} Reintentar</button>
          <a class="btn btn--ghost" href="#/draft">Volver al draft</a>
        </div>
      </section>
    </div>
  `;
}

function renderLoading() {
  const main = $("#main");
  if (!main) return;
  main.innerHTML = `
    <div class="loading-state" role="status">
      <span class="loading-state__mark"></span>
      <p>Cargando la liga…</p>
    </div>
  `;
}

/* --------------------------------------------------------------------------
   Vistas públicas
   -------------------------------------------------------------------------- */

function renderNoLeaguePage() {
  const meta = S.catalog.meta;
  const counts = masterCounts();
  return `
    <section class="page-hero band">
      <div class="band__inner page-hero__grid">
        <div>
          <p class="eyebrow"><span class="dot"></span>Sin liga activa</p>
          <h1>La mesa aún no está abierta.</h1>
          <p class="page-hero__copy">Cuando el admin cree la liga, aquí aparecerá la inscripción con su enlace. Mientras tanto puedes explorar los ${counts.entryCount} Pokémon, sus precios y tus favoritos.</p>
          ${S.isAdmin ? `
            <div class="hero-actions">
              <button class="btn btn--green" type="button" data-action="new-league">Crear liga ${icon("arrow-right")}</button>
              <a class="btn btn--ghost" href="#/admin">Ir al panel</a>
            </div>
          ` : `
            <div class="hero-actions">
              <a class="btn btn--ghost" href="#/rules">Leer el formato</a>
              <a class="btn btn--ghost" href="#/archive">Ver ligas archivadas</a>
            </div>
          `}
        </div>
        <div class="page-hero__stats">
          <div class="hero-stat"><strong>${counts.entryCount}</strong><span>entradas</span></div>
          <div class="hero-stat"><strong>${counts.megaCount}</strong><span>Megas</span></div>
          <div class="hero-stat"><strong>${meta.rounds}</strong><span>picks por equipo</span></div>
        </div>
      </div>
    </section>
    <div class="draft-page">
      <section class="pool-shell" aria-labelledby="pool-title">
        ${renderToolbar()}
        <div id="pool" class="pool">${renderPool()}</div>
      </section>
      <aside class="draft-rail" aria-label="Información">
        <section class="rail-card">
          <div class="rail-card__head"><h2>Cómo funciona</h2><span>Formato</span></div>
          <div class="rail-empty" style="display:grid;gap:10px">
            <p><strong>${meta.rounds} picks</strong> por equipo. El presupuesto y las plazas se fijan al crear la liga.</p>
            <p><strong>Una entrada</strong> solo puede pertenecer a un equipo.</p>
            <p><strong>Favoritos</strong> en este navegador, con total y orden propio.</p>
          </div>
          <a class="rail-card__link" href="#/rules">Leer el formato completo ${icon("arrow-right")}</a>
        </section>
      </aside>
    </div>
  `;
}

function renderRegistrationPage() {
  const config = settings();
  return `
    <section class="registration-hero band" aria-labelledby="registration-title">
      <div class="band__inner registration-hero__grid">
        <div class="registration-hero__copy">
          <p class="eyebrow"><span class="dot"></span>Inscripción abierta</p>
          <h1 id="registration-title">La mesa está abierta.</h1>
          <p>Una liga, ${S.entries.length} Pokémon y un presupuesto de ${config.budget} puntos${config.minSpend === null ? ", sin mínimo obligatorio" : ""}. Apúntate con el enlace del admin, marca tus favoritos y espera a que empiece el draft.</p>
          <div class="registration-stats">
            <div class="registration-stat"><strong>${S.participants.length} / ${config.maxParticipants}</strong><span>plazas</span></div>
            <div class="registration-stat"><strong>8</strong><span>mínimo para abrir</span></div>
            <div class="registration-stat"><strong>${config.rounds}</strong><span>picks por equipo</span></div>
            <div class="registration-stat"><strong>${escapeHTML(budgetRangeLabel(config))}</strong><span>presupuesto final</span></div>
          </div>
        </div>
        ${renderJoinTicket()}
      </div>
    </section>
    ${renderParticipantStrip()}
    <div class="draft-page">
      <section class="pool-shell" aria-labelledby="registration-list-title">
        <div class="registration-list-head">
          <div>
            <p class="eyebrow"><span class="dot"></span>La lista</p>
            <h2 id="registration-list-title">${S.entries.length} Pokémon. Precios de esta liga.</h2>
          </div>
          <p>Puedes explorarla antes de que empiece el draft. Los favoritos se guardan en este navegador.</p>
        </div>
        ${renderToolbar()}
        <div id="pool" class="pool">${renderPool(false)}</div>
      </section>
      <aside class="draft-rail" aria-label="Información de la inscripción">
        ${renderRegistrationRail()}
        ${S.isAdmin ? renderAdminSettingsCard() : ""}
      </aside>
    </div>
  `;
}

function renderJoinTicket() {
  const config = settings();
  const joined = S.identity && S.league && S.identity.leagueId === S.league.id
    ? S.participants.find((participant) => participant.id === S.identity.participantId)
    : null;
  const full = S.participants.length >= config.maxParticipants;
  const recommended = Number.isInteger(config.recommendedMaxParticipants)
    ? config.recommendedMaxParticipants
    : null;
  const info = S.inviteInfo;
  let body = "";

  if (joined) {
    body = `
      <div class="join-success">
        <p class="join-success__title">${icon("check")} Ya estás dentro como ${escapeHTML(joined.name)}</p>
        <p class="form-hint">Tu identidad está guardada en este navegador. Puedes cambiar el nombre hasta que el admin abra el draft; después queda bloqueado.</p>
        <div class="invite-actions">
          <button class="btn btn--small btn--ghost" type="button" data-action="self-rename">${icon("edit")} Cambiar nombre</button>
        </div>
      </div>
    `;
  } else if (full) {
    body = `
      <div class="join-notice">
        <p class="join-notice__title">${icon("users")} La liga está completa</p>
        <p>Se han ocupado las ${config.maxParticipants} plazas. Si alguien libera una, el enlace volverá a funcionar.</p>
      </div>
    `;
  } else if (!S.inviteToken) {
    body = `
      <div class="join-notice">
        <p class="join-notice__title">${icon("lock")} La inscripción es por invitación</p>
        <p>Este enlace no incluye token. Pide al organizador el enlace completo; sin él no se puede crear una plaza.</p>
        <p class="form-hint">La lista sigue siendo pública: puedes mirar precios y tipos mientras tanto.</p>
      </div>
    `;
  } else if (info && !info.valid) {
    body = `
      <div class="join-notice">
        <p class="join-notice__title">${icon("lock")} Enlace no válido</p>
        <p>Este enlace ha caducado o la inscripción ya está cerrada. Pide uno nuevo al organizador.</p>
      </div>
    `;
  } else {
    body = `
      <form class="join-form" id="join-form" novalidate>
        <div class="join-form__row">
          <label class="field__label" for="join-name">Tu nombre</label>
          <input class="input" id="join-name" name="name" type="text" minlength="2" maxlength="100" placeholder="Cómo te llamas en la liga" autocomplete="nickname" required>
        </div>
        <p class="form-hint">Entre 2 y 100 caracteres. Sin cuentas ni contraseñas: este navegador guarda tu identidad y tu secreto.</p>
        <p class="form-error" data-join-error hidden></p>
        <button class="btn btn--primary btn--full" type="submit">Apuntarme ${icon("arrow-right")}</button>
        <p class="form-hint">La inscripción se cierra cuando el admin abre el draft. El nombre debe ser único (sin distinguir mayúsculas ni tildes).</p>
      </form>
    `;
  }

  return `
    <aside class="join-ticket" aria-labelledby="join-title">
      <div class="join-ticket__head">
        <div>
          <p>Inscripción</p>
          <strong id="join-title">${S.participants.length} / ${config.maxParticipants} plazas</strong>
        </div>
        <span class="badge badge--soft">${joined ? "Dentro" : info?.valid ? "Enlace válido" : "Sin enlace"}</span>
      </div>
      <div class="join-ticket__body">
        <h2>Entra en la mesa</h2>
        <p class="join-ticket__intro">Un nombre único, ${config.rounds} picks y una lista enorme.${recommended !== null ? ` El máximo recomendado con esta lista y este presupuesto es ${recommended}.` : ""} El tope configurado es ${config.maxParticipants}.</p>
        ${body}
      </div>
    </aside>
  `;
}

function renderParticipantStrip() {
  return `
    <section class="participant-strip" aria-label="Participantes inscritos">
      <p class="participant-strip__label">En la mesa · ${S.participants.length} de ${settings().maxParticipants}</p>
      <div class="participant-strip__list">
        ${S.participants.length ? S.participants.map((participant) => `
          <span class="participant-pill${isOwnParticipant(participant.id) ? " participant-pill--you" : ""}">
            <span class="participant-pill__avatar" style="--team:${escapeHTML(participant.color)}">${escapeHTML(participantInitial(participant.name))}</span>
            ${escapeHTML(participant.name)}${isOwnParticipant(participant.id) ? " · tú" : ""}
          </span>
        `).join("") : '<span class="form-hint">Todavía no hay nadie. Sé el primero en apuntarte.</span>'}
      </div>
    </section>
  `;
}

function renderRegistrationRail() {
  const config = settings();
  return `
    <section class="rail-card">
      <div class="rail-card__head"><h2>Cómo va</h2><span>Inscripción</span></div>
      <div class="admin-now" style="grid-template-columns:1fr;padding:14px;border:0;background:transparent">
        <div>
          <p class="admin-now__eyebrow">Plazas</p>
          <p class="admin-now__name" style="font-size:34px">${S.participants.length} <span style="font-size:15px;color:inherit;opacity:.68">de ${config.maxParticipants}</span></p>
          <p class="admin-now__meta">Mínimo 8 para abrir el draft.</p>
        </div>
      </div>
    </section>
    <section class="rail-card">
      <div class="rail-card__head"><h2>Reglas rápidas</h2><span>Formato</span></div>
      <div class="rail-empty" style="display:grid;gap:10px">
        <p><strong>${config.rounds} picks</strong> por participante. La lista no se repite.</p>
        <p><strong>${escapeHTML(budgetRangeLabel(config))}</strong> al cerrar el equipo${config.minSpend === null ? " (sin mínimo)" : ""}. El servidor bloquea un pick que haga imposible el rango.</p>
        <p><strong>Orden serpiente</strong> sorteado una vez: ida y vuelta cada ronda.</p>
        <p><strong>Megas</strong> son entradas aparte. Puedes tener varias; solo una por combate.</p>
      </div>
      <a class="rail-card__link" href="#/rules">Leer el formato completo ${icon("arrow-right")}</a>
    </section>
  `;
}

function renderAdminSettingsCard({ adminCard = false } = {}) {
  if (!S.league) return "";
  const config = settings();
  const locked = S.league.status !== "registration";
  const recommended = Number.isInteger(S.recommendedMaxParticipants) ? S.recommendedMaxParticipants : null;
  const sectionClass = adminCard ? "admin-card admin-card--wide settings-card" : "rail-card settings-card";
  const headClass = adminCard ? "admin-card__head" : "rail-card__head";
  const participants = S.participants.length;
  const recommendedBlocks = recommended !== null && (recommended < 8 || participants > recommended);
  const capacityWarning = recommended === null
    ? ""
    : recommended < 8
      ? `Con este presupuesto y esta lista solo caben ${recommended} equipos; necesitas al menos 8. Sube el presupuesto o ajusta el mínimo.`
      : participants > recommended
        ? `Con ${participants} participantes, esta combinación de presupuesto y lista solo da capacidad para ${recommended}. Sube el presupuesto o ajusta el mínimo/lista antes de guardar.`
        : config.maxParticipants > recommended
          ? `El máximo recomendado con esta lista y este presupuesto es ${recommended}. Has escrito ${config.maxParticipants}; la liga puede no cerrar con equipos completos.`
          : "";
  return `
    <section class="${sectionClass}">
      <div class="${headClass}"><h2>Liga, presupuesto y plazas</h2><span>${locked ? "Solo lectura" : "Inscripción"}</span></div>
      <div class="settings-card__body">
      ${locked ? `
        <div class="settings-summary">
          <p><span>Nombre</span><strong>${escapeHTML(S.league.name)}</strong></p>
          <p><span>Presupuesto</span><strong>${escapeHTML(budgetRangeLabel(config))}</strong></p>
          <p><span>Mínimo</span><strong>${escapeHTML(minimumLabel(config))}</strong></p>
          <p><span>Plazas</span><strong>${participants} / ${config.maxParticipants}</strong></p>
          <p><span>Máximo recomendado</span><strong>${recommended === null ? "—" : recommended}</strong></p>
        </div>
        <p class="capacity-note">${icon("lock")} Los ajustes quedan bloqueados al abrir el draft.</p>
      ` : `
        <form class="settings-form" id="admin-settings-form" novalidate data-recommended="${recommended === null ? "" : recommended}">
          <div class="field">
            <label class="field__label" for="admin-league-name">Nombre de la liga</label>
            <input class="input" id="admin-league-name" name="name" type="text" maxlength="100" value="${escapeHTML(S.league.name)}" required>
          </div>
          <div class="settings-grid">
            <label class="field">
              <span class="field__label">Presupuesto máximo</span>
              <input class="input" name="budget" type="number" min="1" step="1" inputmode="numeric" value="${config.budget}" required>
            </label>
            <label class="field">
              <span class="field__label">Mínimo <span style="font-weight:400">(opcional)</span></span>
              <input class="input" name="minSpend" type="number" min="0" step="1" inputmode="numeric" value="${config.minSpend === null ? "" : config.minSpend}" placeholder="Sin mínimo">
            </label>
            <label class="field">
              <span class="field__label">Máximo de participantes</span>
              <input class="input" name="maxParticipants" type="number" min="8" max="100" step="1" inputmode="numeric" value="${config.maxParticipants}" required>
            </label>
          </div>
          <p class="capacity-note" data-settings-recommended>${recommended === null ? "Recomendado: —" : `Recomendado: ${recommended}`}</p>
          <p class="capacity-warning${recommendedBlocks ? " is-blocking" : ""}" data-settings-warning${capacityWarning ? "" : " hidden"}>${capacityWarning}</p>
          <p class="form-error" data-settings-error hidden></p>
          <div class="settings-form__actions">
            <button class="btn btn--primary btn--small" type="submit">Guardar ajustes</button>
            <span class="form-hint">${participants} participantes ahora mismo.</span>
          </div>
        </form>
      `}
      </div>
    </section>
  `;
}

function renderDraftPage() {
  return `
    <section class="draft-hero band" aria-labelledby="draft-hero-title">
      <div class="band__inner">
        <div class="draft-hero__meta">
          <span><span class="dot"></span><span class="draft-hero__live">${S.league.status === "final" ? "Draft cerrado" : "Draft en vivo"}</span></span>
          <span>${escapeHTML(S.league.name)}${S.league.season ? ` · ${escapeHTML(S.league.season)}` : ""} · ${escapeHTML(S.catalog.meta.format)}</span>
        </div>
        ${renderTurnTicket()}
      </div>
    </section>
    <div class="draft-page">
      <section class="pool-shell" aria-labelledby="pool-title">
        ${renderToolbar()}
        <div id="pool" class="pool">${renderPool()}</div>
      </section>
      <aside class="draft-rail" aria-label="Información del draft">
        ${renderRail()}
      </aside>
    </div>
  `;
}

function renderTurnTicket() {
  if (S.league.status === "final") {
    const picks = draftPicks();
    const total = picks.reduce((sum, pick) => sum + pick.price, 0);
    const teams = getTeams();
    const valid = teams.filter(teamIsValid).length;
    return `
      <div class="ticket ticket--final" id="draft-hero-title">
        <div class="ticket__main">
          <div class="ticket__eyebrow eyebrow"><span class="square"></span>Draft completado</div>
          <h1 class="ticket__name">La mesa está servida.</h1>
          <div class="ticket__meta">
            <span><strong class="strong">${S.participants.length}</strong> equipos</span>
            <span><strong class="strong">${picks.length}</strong> picks</span>
            <span><strong class="strong">${total}</strong> pts en juego</span>
            <span>${valid} de ${teams.length} equipos válidos</span>
          </div>
          <div class="ticket__progress">
            <div class="ticket__bar" aria-hidden="true"><span style="width:100%"></span></div>
            <span class="ticket__progress-label">${picks.length} / ${S.order.length} picks</span>
          </div>
          <div class="ticket__footer">
            <p class="ticket__note">${icon("info")} Los equipos quedan guardados. ${S.isAdmin ? "Puedes revisarlos, editarlos desde el panel o archivar la liga." : "El admin puede revisar y archivar la liga."}</p>
            <div class="ticket__actions">
              <a class="btn btn--green" href="#/teams">Ver los equipos ${icon("arrow-right")}</a>
              ${S.isAdmin ? `<button class="btn btn--ghost btn--small" type="button" data-action="archive">${icon("archive")} Archivar</button>` : ""}
            </div>
          </div>
        </div>
        <div class="ticket__stub">
          <span class="ticket__stub-label">Picks</span>
          <span class="ticket__stub-number">${String(picks.length).padStart(2, "0")}</span>
          <span class="ticket__stub-total">de ${S.order.length}</span>
          <span class="ticket__stub-rule"></span>
          <span class="ticket__stub-round">${settings().rounds} rondas</span>
          <span class="ticket__stub-direction">Draft cerrado</span>
        </div>
      </div>
    `;
  }

  const turn = getCurrentTurn();
  const team = turn ? getTeam(turn.participantId) : null;
  const participant = team?.participant;
  const config = settings();
  const picks = draftPicks();
  const progress = S.order.length ? Math.round((picks.length / S.order.length) * 100) : 0;
  const direction = turn && turn.kind === "normal" && turn.round % 2 === 0 ? "vuelta" : "ida";
  const currentName = participant ? participant.name : "Sin turno";
  const budgetLabel = config.budget === null || config.budget === undefined ? "—" : config.budget;
  const remaining = team && team.remaining !== null ? team.remaining : budgetLabel;
  const remainingNegative = typeof remaining === "number" && remaining < 0;
  const yourTurn = team && isOwnParticipant(participant.id);
  const pickLabel = turn?.kind === "penalty" ? "Repesca" : "Pick";
  const pickNumber = turn?.kind === "penalty" ? "P" : (turn ? String(turn.pickNumber).padStart(2, "0") : "00");

  return `
    <div class="ticket" id="draft-hero-title">
      <div class="ticket__main">
        <div class="ticket__eyebrow eyebrow"><span class="square"></span>${turn?.kind === "penalty" ? "Fase de penalización" : "En el reloj"} ${S.isAdmin ? "· modo admin" : ""}</div>
        <h1 class="ticket__name">${escapeHTML(currentName)}</h1>
        <div class="ticket__meta">
          <span class="ticket__team" style="--team:${escapeHTML(participant?.color || "#7b877f")}">${escapeHTML(participantInitial(currentName))}</span>
          <span><strong class="strong">${team ? team.count : 0}</strong> de ${config.rounds} Pokémon</span>
          <span><strong class="strong">${team ? team.spent : 0} / ${budgetLabel}</strong> pts gastados</span>
          <span><strong class="strong" style="${remainingNegative ? "color:var(--red-dark)" : ""}">${remaining}</strong> pts de saldo</span>
        </div>
        <div class="ticket__progress">
          <div class="ticket__bar" role="progressbar" aria-valuemin="0" aria-valuemax="${S.order.length}" aria-valuenow="${picks.length}" aria-label="Progreso del draft">
            <span style="width:${Math.min(progress, 100)}%"></span>
          </div>
          <span class="ticket__progress-label">${picks.length} de ${S.order.length} picks</span>
        </div>
        <div class="ticket__footer">
          <p class="ticket__note">${icon("info")} ${
            S.league.paused
              ? "El draft está pausado. Espera a que el admin lo reanude."
              : yourTurn
                ? "Es tu turno: elige un Pokémon de la lista. El servidor comprueba disponibilidad y presupuesto."
                : S.isAdmin
                  ? "Puedes elegir por el participante en el reloj. El turno avanza solo."
                  : `Espera tu turno. Cuando llegue, podrás elegir desde la lista.`
          }</p>
          <div class="ticket__actions">
            ${yourTurn || S.isAdmin ? `<button class="btn btn--green btn--small" type="button" data-action="focus-pool">${icon("plus")} Elegir Pokémon</button>` : ""}
            ${S.isAdmin ? `
              <button class="btn btn--ghost btn--small" type="button" data-action="toggle-pause">${icon(S.league.paused ? "play" : "pause")} ${S.league.paused ? "Reanudar" : "Pausar"}</button>
              ${picks.length ? `<button class="btn btn--ghost btn--small" type="button" data-action="undo">${icon("undo")} Deshacer</button>` : ""}
              ${picks.length ? `<button class="btn btn--ghost btn--small" type="button" data-action="remove-pick">${icon("trash")} Quitar un pick</button>` : ""}
            ` : ""}
          </div>
        </div>
      </div>
      <div class="ticket__stub">
        <span class="ticket__stub-label">${pickLabel}</span>
        <span class="ticket__stub-number">${pickNumber}</span>
        <span class="ticket__stub-total">${turn?.kind === "penalty" ? `ronda ${turn.round}` : `de ${S.order.length}`}</span>
        <span class="ticket__stub-rule"></span>
        <span class="ticket__stub-round">${turn?.kind === "penalty" ? "Penalización" : `Ronda ${turn ? turn.round : 0} de ${config.rounds}`}</span>
        <span class="ticket__stub-direction">${turn?.kind === "penalty" ? "Repesca" : `${direction} ${direction === "ida" ? "→" : "←"}`}</span>
      </div>
    </div>
  `;
}

function renderToolbarBalance() {
  const participantId = ownBalanceParticipantId();
  if (!participantId) return "";
  const config = settings();
  if (config.budget === null || config.budget === undefined) return "";
  const team = getTeam(participantId);
  const balance = team.remaining === null ? config.budget - team.spent : team.remaining;
  const negative = balance < 0;
  return `
    <p class="toolbar__balance${negative ? " is-negative" : ""}">
      <strong>${balance} pts de saldo</strong>
      <span>· ${escapeHTML(team.participant.name)} · ${team.spent}/${config.budget}</span>
    </p>
  `;
}

function ownBalanceParticipantId() {
  if (!S.league) return null;
  if (S.identity && S.identity.leagueId === S.league.id) {
    const participant = S.participants.find((item) => item.id === S.identity.participantId);
    if (participant) return participant.id;
  }
  if (S.isAdmin) {
    const turn = getCurrentTurn();
    if (turn?.participantId) return turn.participantId;
  }
  return null;
}

function renderToolbar() {
  const config = settings();
  const pickedIds = new Set(S.picks.map((pick) => pick.entryId));
  const availableCount = S.entries.filter((entry) => !pickedIds.has(entry.id)).length;
  const pickedCount = S.entries.length - availableCount;
  const active = activeFilterCount();
  const priceOptions = Object.entries(PRICE_FILTERS)
    .map(([value, item]) => `<option value="${escapeHTML(value)}"${S.filters.price === value ? " selected" : ""}>${escapeHTML(item.label)}</option>`)
    .join("");
  const megaOptions = [
    ["all", "Todas"],
    ["only", "Solo Megas"],
    ["exclude", "Sin Megas"],
  ].map(([value, label]) => `<option value="${value}"${S.filters.mega === value ? " selected" : ""}>${escapeHTML(label)}</option>`).join("");
  const sortOptions = Object.entries(LIST_SORTS)
    .map(([value, label]) => `<option value="${escapeHTML(value)}"${(S.filters.sort || "default") === value ? " selected" : ""}>${escapeHTML(label)}</option>`)
    .join("");

  return `
    <div class="toolbar">
      <div class="toolbar__top">
        <label class="search">
          <span class="sr-only">Buscar Pokémon</span>
          ${icon("search", "search__icon")}
          <input id="search-input" type="search" placeholder="Buscar Pokémon, tipo o alias…" value="${escapeHTML(S.filters.query)}" autocomplete="off" spellcheck="false">
          <kbd aria-hidden="true">/</kbd>
        </label>
        <button class="filter-toggle" id="filter-toggle" type="button" data-action="toggle-filters" aria-expanded="${S.filterDeckOpen}" aria-controls="filter-deck">
          ${icon("filter")} Filtros <span class="filter-toggle__count" id="filter-count">${active}</span>
        </button>
        <p class="toolbar__count" id="toolbar-count">${availableCount} disponibles · ${pickedCount} elegidos</p>
        ${renderToolbarBalance()}
      </div>
      <div class="filter-deck" id="filter-deck" data-open="${S.filterDeckOpen}">
        <div class="filter-row">
          <div class="filter-group">
            <span class="filter-group__label">Disponibilidad</span>
            <div class="segmented" role="group" aria-label="Disponibilidad">
              <button type="button" data-action="availability" data-value="available" aria-pressed="${S.filters.availability === "available"}">Disponibles</button>
              <button type="button" data-action="availability" data-value="all" aria-pressed="${S.filters.availability === "all"}">Todos</button>
              <button type="button" data-action="availability" data-value="picked" aria-pressed="${S.filters.availability === "picked"}">Elegidos</button>
            </div>
          </div>
          <div class="filter-group filter-select">
            <span class="filter-group__label">Mega</span>
            <div class="select-wrap">
              <select class="select" id="filter-mega" aria-label="Filtrar por Mega">${megaOptions}</select>
              ${icon("chevron-down")}
            </div>
          </div>
          <div class="filter-group filter-select">
            <span class="filter-group__label">Precio</span>
            <div class="select-wrap">
              <select class="select" id="filter-price" aria-label="Filtrar por precio">${priceOptions}</select>
              ${icon("chevron-down")}
            </div>
          </div>
          <div class="filter-group filter-select">
            <span class="filter-group__label">Orden</span>
            <div class="select-wrap">
              <select class="select" id="filter-sort" aria-label="Ordenar la lista">${sortOptions}</select>
              ${icon("chevron-down")}
            </div>
          </div>
          <button class="filter-fav" type="button" data-action="toggle-favorites" aria-pressed="${S.filters.favoritesOnly}">
            ${icon("star")} Solo favoritos <span class="filter-fav__count" id="fav-count">${S.favorites.length}</span>
          </button>
        </div>
        <div class="filter-row">
          <div class="type-filter" id="type-filter" role="group" aria-labelledby="type-filter-label">
            <span class="filter-group__label" id="type-filter-label">Tipos <span style="font-weight:400">(cualquiera de los seleccionados)</span></span>
            <button class="type-chip type-chip--any" type="button" data-action="type-any" aria-pressed="${S.filters.types.length === 0}">Cualquiera</button>
            ${S.catalog.types.map((type) => `
              <button class="type-chip" type="button" data-action="type" data-type="${escapeHTML(type.id)}" style="${typeStyle(type.id)}" aria-pressed="${S.filters.types.includes(type.id)}">${escapeHTML(type.name)}</button>
            `).join("")}
          </div>
        </div>
        <div class="filter-row filter-row--bottom">
          <span class="form-hint">${S.league?.status === "registration" ? "El admin puede ajustar precios y entradas hasta abrir el draft." : "Los precios están congelados para esta liga."}${S.league ? ` Presupuesto ${escapeHTML(budgetRangeLabel(config))}${config.minSpend === null ? " (sin mínimo)" : ""}.` : ""}</span>
          <button class="filter-clear" id="clear-filters" type="button" data-action="clear-filters"${hasActiveFilters() ? "" : " hidden"}>${icon("close")} Limpiar filtros</button>
        </div>
      </div>
    </div>
  `;
}

function renderPool(withHeading = true) {
  if (!S.entries.length) {
    return '<div class="empty-state"><span class="empty-state__mark">' + icon("search") + "</span><h3>No hay datos de la lista</h3><p>Comprueba que la lista maestra tenga entradas activas en Supabase.</p></div>";
  }
  const filtered = getFilteredEntries();
  const { favorites, rest } = splitPool(filtered);
  const isFavMode = S.filters.favoritesOnly;
  let shownRest = [];
  let remaining = 0;

  if (!isFavMode) {
    shownRest = rest.slice(0, S.limit);
    remaining = rest.length - shownRest.length;
  }

  const shownTotal = favorites.length + shownRest.length;
  const listSort = S.filters.sort || "default";
  const sortNote = listSort === "default"
    ? (S.filters.types.length >= 2 ? " · ordenado por coincidencia de tipos" : "")
    : ` · ${LIST_SORTS[listSort]}`;
  const heading = withHeading ? `
    <div class="pool-head">
      <h2 id="pool-title">Pokémon <span>${filtered.length} ${filtered.length === 1 ? "entrada" : "entradas"}</span></h2>
      <p>${S.filters.availability === "available" ? "Solo lo que sigue libre" : S.filters.availability === "picked" ? "Lo que ya tiene equipo" : "La lista completa"}${sortNote} · marca con la estrella para fijar arriba.</p>
    </div>
  ` : "";

  if (!filtered.length) {
    const noFavorites = isFavMode && S.favorites.length === 0;
    return `${heading}${noFavorites ? `
      <div class="empty-state">
        <span class="empty-state__mark">${icon("star")}</span>
        <h3>Aún no tienes favoritos</h3>
        <p>Marca con la estrella los Pokémon que quieras vigilar. Subirán arriba y podrás filtrarlos sin perder de vista el resto de la lista.</p>
        <button class="btn btn--ghost" type="button" data-action="clear-filters">Ver todos los Pokémon</button>
      </div>
    ` : `
      <div class="empty-state">
        <span class="empty-state__mark">${icon("search")}</span>
        <h3>No hay Pokémon con esos filtros</h3>
        <p>${isFavMode ? "Ninguno de tus favoritos coincide con la búsqueda o los filtros activos." : "Prueba a quitar un tipo, ampliar el precio o buscar otro nombre."}</p>
        <button class="btn btn--ghost" type="button" data-action="clear-filters">Limpiar filtros</button>
      </div>
    `}`;
  }

  if (S.filters.types.length >= 2) {
    const shown = filtered.slice(0, S.limit);
    const restCount = filtered.length - shown.length;
    const rows = shown.map((entry) => renderEntryRow(entry)).join("");
    const typeOrderActive = listSort === "default";
    const note = typeOrderActive
      ? '<p class="pool-note">Primero los que coinciden con más tipos. Los favoritos llevan estrella, pero se mezclan para respetar ese orden.</p>'
      : `<p class="pool-note">Ordenado por ${LIST_SORTS[listSort]}. Los favoritos llevan estrella y se mezclan con el resto.</p>`;
    const favoritesSummary = !isFavMode && S.favorites.length ? `
      <div class="fav-summary">
        <span>${icon("star")} ${S.favorites.length} ${S.favorites.length === 1 ? "favorito" : "favoritos"} en total</span>
        ${favoriteTotalMarkup()}
      </div>
    ` : "";
    const list = isFavMode ? `
      <section class="fav-group" aria-labelledby="multi-fav-title">
        <div class="fav-group__head">
          <div class="fav-group__title-wrap">
            <h2 class="fav-group__title" id="multi-fav-title">${icon("star")} Solo favoritos <span>${filtered.length}</span></h2>
            <p class="fav-group__hint">${typeOrderActive ? "Ordenado por coincidencia de tipos." : `Ordenado por ${LIST_SORTS[listSort]}.`}</p>
          </div>
          <div class="fav-group__actions">
            ${favoriteTotalMarkup()}
            ${S.favorites.length ? '<button class="text-btn text-btn--danger" type="button" data-action="clear-favorites">Quitar todos</button>' : ""}
          </div>
        </div>
        <div class="entry-list" style="border:0;border-radius:0;background:transparent">${rows}</div>
      </section>
    ` : `<div class="entry-list">${rows}</div>`;
    return `${heading}${favoritesSummary}${note}${list}${restCount > 0 ? `
      <button class="load-more" type="button" data-action="load-more">
        ${icon("chevron-down")} Ver ${Math.min(60, restCount)} más · quedan ${restCount}
      </button>
    ` : ""}<p class="form-hint" style="margin-top:10px;text-align:right" id="pool-count-line">Mostrando ${shown.length} de ${filtered.length}</p>`;
  }

  const favoriteHint = S.favoriteSort === "manual"
    ? "Arrastra el asa para ordenar."
    : S.favoriteSort === "price"
      ? "Ordenado por puntos, de más a menos."
      : "Ordenado alfabéticamente.";
  const favoritesSection = favorites.length ? `
    <section class="fav-group" aria-labelledby="fav-title">
      <div class="fav-group__head">
        <div class="fav-group__title-wrap">
          <h2 class="fav-group__title" id="fav-title">${icon("star")} ${isFavMode ? "Solo favoritos" : "Tus favoritos"} <span>${favorites.length}</span></h2>
          <p class="fav-group__hint">${favoriteHint}</p>
        </div>
        <div class="fav-group__actions">
          ${favoriteTotalMarkup()}
          ${favoriteSortMarkup()}
          ${S.favorites.length ? '<button class="text-btn text-btn--danger" type="button" data-action="clear-favorites">Quitar todos</button>' : ""}
        </div>
      </div>
      <div class="entry-list" style="border:0;border-radius:0;background:transparent">
        ${favorites.map((entry) => renderEntryRow(entry, { favoriteGroup: true })).join("")}
      </div>
    </section>
  ` : "";

  const restSection = shownRest.length ? `
    <section aria-label="${isFavMode ? "Favoritos" : "Pokémon disponibles"}">
      ${!isFavMode && favorites.length ? `<div class="pool-head" style="margin-top:0"><h2 style="font-size:16px">Resto de la lista <span>${rest.length}</span></h2></div>` : ""}
      <div class="entry-list">
        ${shownRest.map((entry) => renderEntryRow(entry)).join("")}
      </div>
      ${remaining > 0 ? `
        <button class="load-more" type="button" data-action="load-more">
          ${icon("chevron-down")} Ver ${Math.min(60, remaining)} más · quedan ${remaining}
        </button>
      ` : ""}
    </section>
  ` : "";

  const countText = filtered.length ? `Mostrando ${shownTotal} de ${filtered.length}` : "Sin resultados";
  return `${heading}${favoritesSection}${restSection}${filtered.length ? `<p class="form-hint" style="margin-top:10px;text-align:right" id="pool-count-line">${countText}</p>` : ""}`;
}

function renderEntryRow(entry, { favoriteGroup = false } = {}) {
  const picked = getEntryPick(entry.id);
  const buyer = picked ? getParticipant(picked.participantId) : null;
  const isFavorite = S.favorites.includes(entry.id);
  const canFavorite = !picked || isFavorite;
  const canPick = canPickNow() && !picked;
  const canReorder = favoriteGroup && S.favoriteSort === "manual" && S.filters.types.length < 2;
  const favoriteLabel = isFavorite
    ? `Quitar ${entry.name} de favoritos`
    : picked
      ? `${entry.name} ya está elegido; no se puede añadir a favoritos`
      : `Añadir ${entry.name} a favoritos`;
  const types = entry.types.map((typeId) => {
    const type = S.typeById.get(typeId);
    return `<span class="entry__type-dot" style="${typeStyle(typeId)}">${escapeHTML(type ? type.name : typeId)}</span>`;
  }).join('<span class="entry__type-sep" aria-hidden="true">·</span>');

  return `
    <article class="entry${picked ? " is-picked" : ""}${favoriteGroup ? " is-favorite" : ""}" data-entry-id="${escapeHTML(entry.id)}">
      ${entrySpriteButton(entry)}
      <div class="entry__body">
        <div class="entry__title">
          <button class="entry__name" type="button" data-action="detail" data-id="${escapeHTML(entry.id)}">${escapeHTML(entry.name)}</button>
          ${entry.isMega ? '<span class="badge badge--mega">Mega</span>' : ""}
          ${entry.styleSets.length ? '<span class="badge badge--soft">4 estilos</span>' : ""}
          ${entry.spriteApproximate ? '<span class="badge badge--warn">Sprite aprox.</span>' : ""}
          ${picked ? `<span class="badge badge--picked">Elegido por ${escapeHTML(buyer ? buyer.name : "—")}</span>` : ""}
        </div>
        <div class="entry__types">
          ${types}
          ${entry.styleSets.length ? '<span class="entry__note">elige estilo</span>' : ""}
        </div>
      </div>
      <div class="entry__price"><strong>${entry.price}</strong><span>pts</span></div>
      <div class="entry__actions">
        ${canReorder ? `<button class="drag-btn" type="button" data-fav-drag="${escapeHTML(entry.id)}" aria-label="Reordenar ${escapeHTML(entry.name)}. Arrastra o usa las flechas arriba y abajo." title="Arrastra para ordenar">${icon("grip")}</button>` : ""}
        <button class="star-btn${isFavorite ? " is-fav" : ""}" type="button" id="star-${escapeHTML(entry.id)}" data-action="fav" data-id="${escapeHTML(entry.id)}" aria-label="${escapeHTML(favoriteLabel)}" aria-pressed="${isFavorite}"${canFavorite ? "" : " disabled"}>
          ${icon("star")}
        </button>
        ${canPick ? `<button class="pick-btn" type="button" data-action="pick" data-id="${escapeHTML(entry.id)}">${icon("plus")} ${S.isAdmin ? "Elegir" : "Elegir"}</button>` : ""}
      </div>
    </article>
  `;
}

function renderRail() {
  const turn = getCurrentTurn();
  const config = settings();
  const round = turn?.kind === "normal"
    ? turn.round
    : turn?.kind === "penalty"
      ? config.rounds
      : (S.league.status === "final" ? config.rounds : 1);
  const direction = round % 2 === 0 ? "vuelta" : "ida";
  const slots = S.order.filter((slot) => slot.round === round);
  const pickByNumber = getPickByNumber();
  const recent = [...S.picks].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 5);
  const penaltyPending = S.queue.filter((row) => !row.consumedPickId);
  const adminCard = S.isAdmin && S.league.status === "draft" ? `
    <section class="rail-card rail-card--admin">
      <div class="rail-card__head"><h2>Modo admin</h2><span>Media el draft</span></div>
      <div class="rail-admin">
        <div class="rail-admin__line"><span>Turno</span><strong>${turn ? escapeHTML(getParticipant(turn.participantId).name) : "—"}</strong></div>
        <button class="btn btn--primary btn--small" type="button" data-action="focus-pool">${icon("plus")} Elegir en la lista</button>
        <button class="btn btn--ghost btn--small" type="button" data-action="toggle-pause">${icon(S.league.paused ? "play" : "pause")} ${S.league.paused ? "Reanudar" : "Pausar"}</button>
        <button class="btn btn--ghost btn--small" type="button" data-action="remove-pick">${icon("trash")} Quitar un pick</button>
      </div>
    </section>
  ` : "";

  const queueCard = S.league.phase === "penalty" && S.queue.length ? `
    <section class="rail-card">
      <div class="rail-card__head"><h2>Penalización</h2><span>${penaltyPending.length} ${penaltyPending.length === 1 ? "pendiente" : "pendientes"}</span></div>
      <ol class="order-list">
        ${S.queue.map((row) => {
          const participant = getParticipant(row.participantId);
          const isCurrent = !row.consumedPickId && penaltyPending[0]?.id === row.id;
          return `
            <li class="order-item${isCurrent ? " is-current" : ""}${row.consumedPickId ? " is-done" : ""}">
              <span class="order-item__avatar" style="--team:${escapeHTML(participant.color)}">${escapeHTML(participantInitial(participant.name))}</span>
              <span class="order-item__main">
                <span class="order-item__name">${escapeHTML(participant.name)}${isOwnParticipant(participant.id) ? " · tú" : ""}</span>
                <span class="order-item__meta">Ronda de repesca ${row.penaltyRound}</span>
              </span>
              <span class="order-item__side">${row.consumedPickId ? "✓" : isCurrent ? "En el reloj" : `#${row.slot}`}</span>
            </li>
          `;
        }).join("")}
      </ol>
    </section>
  ` : "";

  return `
    <section class="rail-card">
      <div class="rail-card__head"><h2>Orden · Ronda ${round}</h2><span>${direction} ${direction === "ida" ? "→" : "←"}</span></div>
      <ol class="order-list">
        ${slots.length ? slots.map((slot) => {
          const participant = getParticipant(slot.participantId);
          const isCurrent = Boolean(turn && turn.kind === "normal" && turn.pickNumber === slot.pickNumber);
          const pick = pickByNumber.get(slot.pickNumber);
          const pickEntry = pick ? getLeagueEntry(pick.leagueEntryId) : null;
          const slotTeam = getTeam(slot.participantId);
          return `
            <li class="order-item${isCurrent ? " is-current" : ""}${pick ? " is-done" : ""}">
              <span class="order-item__avatar" style="--team:${escapeHTML(participant.color)}">${escapeHTML(participantInitial(participant.name))}</span>
              <span class="order-item__main">
                <span class="order-item__name">${escapeHTML(participant.name)}${isOwnParticipant(participant.id) ? " · tú" : ""}</span>
                <span class="order-item__meta">${pickEntry ? escapeHTML(pickEntry.name) : `${slotTeam.count} de ${config.rounds} · ${slotTeam.spent}/${config.budget} pts`}</span>
              </span>
              <span class="order-item__side">${isCurrent ? "En el reloj" : pick ? "✓" : `#${slot.pickNumber}`}</span>
            </li>
          `;
        }).join("") : '<li class="rail-empty">El orden se sortea al abrir el draft.</li>'}
      </ol>
      <a class="rail-card__link" href="#/teams">Ver los equipos ${icon("arrow-right")}</a>
    </section>
    ${queueCard}
    <section class="rail-card">
      <div class="rail-card__head"><h2>Últimos picks</h2><span>${draftPicks().length} en total</span></div>
      ${recent.length ? `
        <div class="recent-list">
          ${recent.map((pick) => {
            const entry = getLeagueEntry(pick.leagueEntryId);
            if (!entry) return "";
            const participant = getParticipant(pick.participantId);
            const label = pick.kind === "penalty" ? "repesca" : pick.kind === "edit" ? "edición" : `pick ${pick.pickNumber}`;
            return `
              <div class="recent-item">
                ${recentSprite(entry)}
                <div class="recent-item__main">
                  <span class="recent-item__name">${escapeHTML(entry.name)}</span>
                  <span class="recent-item__meta">${escapeHTML(participant.name)} · ${label}</span>
                </div>
                <span class="recent-item__price">${pick.price} pts</span>
              </div>
            `;
          }).join("")}
        </div>
      ` : '<p class="rail-empty">Todavía no hay picks. El primero abre la mesa.</p>'}
    </section>
    <section class="rail-card">
      <div class="rail-card__head"><h2>La mesa</h2><span>Formato</span></div>
      <div class="rail-empty" style="display:grid;gap:8px">
        <p><strong>${config.rounds} picks</strong> por equipo. ${escapeHTML(budgetRangeLabel(config))} al cerrar${config.minSpend === null ? " (sin mínimo)" : ""}.</p>
        <p><strong>Una Mega</strong> por combate; puedes tener varias en el equipo.</p>
        <p><strong>Exclusividad:</strong> cada entrada pertenece a un solo equipo.</p>
      </div>
      <a class="rail-card__link" href="#/rules">Leer el formato completo ${icon("arrow-right")}</a>
    </section>
    ${adminCard}
  `;
}

/* --------------------------------------------------------------------------
   Equipos
   -------------------------------------------------------------------------- */

function renderTeamsPage() {
  if (!S.league) {
    return `
      <section class="page-hero band">
        <div class="band__inner page-hero__grid">
          <div><p class="eyebrow"><span class="dot"></span>Equipos</p><h1>Todavía no hay liga.</h1><p class="page-hero__copy">Cuando el admin cree la liga y se abra el draft, los equipos aparecerán aquí.</p></div>
        </div>
      </section>
    `;
  }

  if (S.league.status === "registration") {
    return `
      <section class="page-hero band">
        <div class="band__inner page-hero__grid">
          <div>
            <p class="eyebrow"><span class="dot"></span>Equipos</p>
            <h1>Todavía no hay equipos.</h1>
            <p class="page-hero__copy">La liga sigue en inscripción. Cuando el admin abra el draft, cada participante empezará a llenar su tablero.</p>
          </div>
          <div class="page-hero__stats">
            <div class="hero-stat"><strong>${S.participants.length}</strong><span>participantes</span></div>
            <div class="hero-stat"><strong>${S.entries.length}</strong><span>Pokémon</span></div>
          </div>
        </div>
      </section>
      <div class="teams-page">
        <div class="empty-state">
          <span class="empty-state__mark">${icon("users")}</span>
          <h3>El draft aún no ha empezado</h3>
          <p>Vuelve a la lista para explorar precios y tipos, o consulta el formato. Los equipos aparecerán aquí en cuanto se registre el primer pick.</p>
          <a class="btn btn--green" href="#/draft">Ir a la lista ${icon("arrow-right")}</a>
        </div>
      </div>
    `;
  }

  const teams = getTeams();
  const config = settings();
  const total = teams.reduce((sum, team) => sum + team.spent, 0);
  const valid = teams.filter(teamIsValid).length;
  const final = S.league.status === "final" || S.league.status === "archived";
  const archived = S.league.status === "archived";

  return `
    <section class="page-hero band">
      <div class="band__inner page-hero__grid">
        <div>
          <p class="eyebrow"><span class="dot"></span>${final ? "Draft completado" : "Equipos en construcción"}</p>
          <h1>${final ? "Los equipos de la liga." : "El tablero, equipo a equipo."}</h1>
          <p class="page-hero__copy">${final ? `Cada equipo tiene ${config.rounds} Pokémon. Revisa totales, tipos y Megas; los avisos no bloquean la edición del admin.` : "Cada tarjeta sigue el rastro de su equipo: gasto, picks y huecos. La lista se actualiza sola."}</p>
        </div>
        <div class="page-hero__stats">
          <div class="hero-stat"><strong>${teams.length}</strong><span>equipos</span></div>
          <div class="hero-stat"><strong>${draftPicks().length}</strong><span>picks</span></div>
          <div class="hero-stat"><strong>${total}</strong><span>pts gastados</span></div>
          ${final ? `<div class="hero-stat"><strong>${valid}</strong><span>válidos</span></div>` : ""}
        </div>
      </div>
    </section>
    <div class="teams-page">
      ${archived ? `
        <div class="teams-note" style="border-left-color:var(--green)">
          <span>${icon("archive")} <strong>Liga archivada.</strong> Los equipos se conservan en modo lectura.</span>
          ${S.isAdmin ? `<button class="btn btn--small btn--green" type="button" data-action="new-league">Crear nueva liga ${icon("arrow-right")}</button>` : ""}
        </div>
      ` : ""}
      <div class="teams-note">
        <span>${icon("info")} <strong>Varias Megas por equipo están permitidas.</strong> Solo una puede entrar en combate.</span>
        <span>Los avisos de presupuesto o roster no bloquean una edición del admin.</span>
      </div>
      <div class="team-grid">
        ${teams.map((team) => renderTeamCard(team, { final })).join("")}
      </div>
    </div>
  `;
}

function renderTeamCard(team, { final }) {
  const config = settings();
  const complete = team.count === config.rounds;
  const budgetOk = budgetIsOk(team.spent, config);
  const valid = complete && budgetOk;
  const stateBadge = final
    ? (valid ? '<span class="badge badge--ok">Válido</span>' : '<span class="badge badge--warn">Revisar</span>')
    : `<span class="badge badge--neutral">${complete ? "Completo" : `Faltan ${Math.max(config.rounds - team.count, 0)}`}</span>`;
  const budget = config.budget;
  const meter = budget === null || budget === undefined ? 0 : Math.min((team.spent / budget) * 100, 100);
  const over = budget !== null && budget !== undefined && team.spent > budget;
  const low = config.minSpend !== null && config.minSpend !== undefined && team.spent < config.minSpend;
  const meterClass = over ? " is-over" : low ? " is-low" : "";
  const minTick = config.minSpend !== null && config.minSpend !== undefined && budget
    ? `<span class="budget-meter__tick" style="left:${Math.min((config.minSpend / budget) * 100, 100)}%" title="Mínimo ${config.minSpend}"></span>`
    : "";
  const remaining = team.remaining === null ? "—" : team.remaining;
  const rows = team.picks.map((pick) => `
    <li class="roster__row" aria-label="${escapeHTML(pick.entry.name)}, ${escapeHTML(typeNames(pick.entry))}, ${pick.price} puntos">
      <span class="roster__sprite">${pick.entry.sprite ? `<img src="${escapeHTML(pick.entry.sprite)}" alt="" width="27" height="27" loading="lazy" decoding="async">` : entrySprite(pick.entry, { className: "roster-sprite", decorative: true })}</span>
      <span class="roster__main">
        <span class="roster__name">${escapeHTML(pick.entry.name)}</span>
        ${pick.entry.isMega ? '<span class="badge badge--mega" style="font-size:8px;min-height:15px;padding:1px 4px">Mega</span>' : ""}
        ${pick.kind === "penalty" ? '<span class="badge badge--warn" style="font-size:8px;min-height:15px;padding:1px 4px">Repesca</span>' : ""}
        <span class="roster__types">${typeDots(pick.entry)}</span>
      </span>
      <span class="roster__price">${pick.price} pts</span>
    </li>
  `).join("");
  const emptyRows = Array.from({ length: Math.max(config.rounds - team.count, 0) }).map(() => `
    <li class="roster__row is-empty">
      <span class="roster__sprite">+</span>
      <span class="roster__main"><span class="roster__empty-label">Pendiente</span></span>
      <span class="roster__price">—</span>
    </li>
  `).join("");

  return `
    <article class="team-card${isOwnParticipant(team.participant.id) ? " is-own" : ""}" style="--team:${escapeHTML(team.participant.color)}" data-team-id="${escapeHTML(team.participant.id)}">
      <header class="team-card__head">
        <span class="team-card__avatar">${escapeHTML(participantInitial(team.participant.name))}</span>
        <div class="team-card__identity">
          <h2 class="team-card__name">${escapeHTML(team.participant.name)}${isOwnParticipant(team.participant.id) ? " · tú" : ""}</h2>
          <p class="team-card__count">${team.count} de ${config.rounds} Pokémon · ${team.megaCount} ${team.megaCount === 1 ? "Mega" : "Megas"}${team.participant.penaltyPicks ? ` · ${team.participant.penaltyPicks} penalización(es)` : ""}</p>
        </div>
        <span class="team-card__state">${stateBadge}</span>
      </header>
      <div class="team-card__budget">
        <div class="team-card__budget-line">
          <span>${team.spent}${budget === null || budget === undefined ? "" : `/${budget}`} pts gastados</span>
          <strong style="${over ? "color:var(--red-dark)" : ""}">${over ? `Excedido por ${team.spent - budget}` : `${remaining} pts de saldo`}</strong>
        </div>
        <div class="budget-meter" aria-hidden="true">
          <span class="budget-meter__fill${meterClass}" style="width:${meter}%"></span>
          ${minTick}
        </div>
        <div class="budget-scale"><span>0</span><span>${escapeHTML(minimumLabel(config))}</span><span>${budget === null || budget === undefined ? "—" : budget}</span></div>
      </div>
      <ol class="roster" aria-label="Roster de ${escapeHTML(team.participant.name)}">
        ${rows}${emptyRows}
      </ol>
      <footer class="team-card__foot">
        <span>${team.picks.length ? `Último: ${escapeHTML(team.picks[team.picks.length - 1].entry.name)}` : "Sin picks todavía"}</span>
        <span style="display:flex;gap:6px;align-items:center">
          <button class="text-btn" type="button" data-action="view-team" data-id="${escapeHTML(team.participant.id)}">Ver ficha ${icon("chevron-right")}</button>
          ${S.isAdmin && S.league.status === "final" ? `<button class="text-btn" type="button" data-action="edit-team" data-id="${escapeHTML(team.participant.id)}">${icon("edit")} Editar</button>` : ""}
        </span>
      </footer>
    </article>
  `;
}

/* --------------------------------------------------------------------------
   Formato y archivo
   -------------------------------------------------------------------------- */

function renderRulesPage() {
  const counts = masterCounts();
  const config = settings();
  const budgetRule = config.budget === null || config.budget === undefined
    ? "El presupuesto y las plazas se fijan al crear la liga; cada equipo debe cerrar dentro de ese presupuesto."
    : config.minSpend === null
      ? `Cada equipo debe cerrar con un máximo de ${config.budget} puntos; no hay mínimo obligatorio.`
      : `Cada equipo debe cerrar entre ${config.minSpend} y ${config.budget} puntos.`;
  return `
    <section class="page-hero band">
      <div class="band__inner page-hero__grid">
        <div>
          <p class="eyebrow"><span class="dot"></span>Formato y reglas</p>
          <h1>National Dex Doubles, sin simulador.</h1>
          <p class="page-hero__copy">Esta web organiza el draft y deja los equipos listos. Los combates se juegan fuera: aquí no hay daño, cálculo de coberturas ni recomendaciones de picks.</p>
        </div>
        <div class="page-hero__stats">
          <div class="hero-stat"><strong>${counts.entryCount}</strong><span>entradas</span></div>
          <div class="hero-stat"><strong>${counts.megaCount}</strong><span>Megas</span></div>
          <div class="hero-stat"><strong>${config.rounds}</strong><span>picks por equipo</span></div>
        </div>
      </div>
    </section>
    <div class="rules-page">
      <div class="rules-intro">
        <h2>Un draft de ${config.rounds} rondas, ida y vuelta.</h2>
        <div>
          <p>Cada participante se apunta con un nombre único y recibe un orden sorteado una sola vez. La primera ronda va del primer participante al último; la segunda, al revés; y así hasta la última. Cada Pokémon solo puede pertenecer a un equipo.</p>
          <p>Cuando llega su turno, el participante elige desde su navegador con su secreto de participante. El servidor valida el turno, la disponibilidad, la exclusividad y el presupuesto. El admin media, puede pausar, elegir por el turno actual si alguien no está, deshacer el último pick o quitar un pick concreto.</p>
        </div>
      </div>

      <div class="steps">
        <article class="step"><span class="step__num">01</span><h3>Te apuntas</h3><p>Con un nombre único y el enlace de invitación. Sin cuenta ni contraseña: tu navegador guarda un secreto.</p></article>
        <article class="step"><span class="step__num">02</span><h3>Se sortea el orden</h3><p>Una vez, al abrir el draft. El orden avanza en serpiente y los nombres quedan bloqueados.</p></article>
        <article class="step"><span class="step__num">03</span><h3>Diez picks</h3><p>La lista es exclusiva. Cada elección descuenta puntos y deja menos Pokémon libres.</p></article>
        <article class="step"><span class="step__num">04</span><h3>Se cierran los equipos</h3><p>El admin revisa totales, avisa de desajustes y archiva la liga cuando toca.</p></article>
      </div>

      <div class="rules-grid">
        <article class="rule">
          <h2>Presupuesto</h2>
          <p>${budgetRule} El servidor bloquea un pick si, con los precios que quedan, el equipo ya no podría terminar dentro del rango. No hay botón de forzar: si un pick impide cerrar, el admin puede quitar un pick concreto para liberar puntos.</p>
        </article>
        <article class="rule">
          <h2>Exclusividad</h2>
          <p>Una entrada solo puede estar en un equipo. Las Megas y las formas son entradas separadas, con su precio y su sprite. Charizard y Charizard-Mega-X pueden coexistir, incluso en equipos distintos.</p>
        </article>
        <article class="rule">
          <h2>Deshacer y quitar</h2>
          <p><strong>Deshacer el último pick</strong> vuelve atrás el turno, devuelve el Pokémon a la lista y no penaliza. <strong>Quitar un pick concreto</strong> libera ese Pokémon y obliga al equipo afectado a reponerlo al final, en la fase de penalización, en orden serpiente. El resto del draft no cambia.</p>
        </article>
        <article class="rule">
          <h2>Tu acceso</h2>
          <p>Este navegador guarda un secreto personal para elegir en tu turno. Si lo pierdes o cambias de dispositivo, pide al admin que lo regenere: te dará el secreto nuevo o el enlace de recuperación. El secreto anterior deja de valer en cuanto se genera el nuevo.</p>
        </article>
        <article class="rule">
          <h2>Pausa y correcciones</h2>
          <p>El admin puede pausar el draft: los participantes dejan de poder elegir, pero el admin sigue pudiendo corregir y elegir por el turno actual. Deshacer o quitar un pick pausa el draft automáticamente; el admin lo reanuda cuando termina.</p>
        </article>
        <article class="rule">
          <h2>Megas</h2>
          <p>Puedes tener varias Megas en el roster. En combate, solo una puede megaevolucionar. Es una regla de la liga, no una restricción del draft.</p>
        </article>
        <article class="rule">
          <h2>Oricorio</h2>
          <p>Una sola entrada con cuatro estilos: Baile, Pom-Pom, Pa'u y Sensu. El filtro de tipos la encuentra por cualquiera de sus cinco tipos; el estilo se elige en combate.</p>
        </article>
        <article class="rule">
          <h2>La lista congelada</h2>
          <p>Los precios, tipos y sprites se copian al crear la liga. El admin puede ajustar esa copia durante la inscripción; al abrir el draft se congela y ya no cambia, ni siquiera si después se edita la lista maestra.</p>
        </article>
        <article class="rule">
          <h2>Edición del admin</h2>
          <p>Después del draft, el admin puede corregir un equipo. La exclusividad es obligatoria; los avisos de presupuesto o de número de Pokémon no bloquean el cambio, pero quedan registrados. Archivar una liga con equipos inválidos pide una confirmación extra.</p>
        </article>
        <article class="rule">
          <h2>Reinicios</h2>
          <p><strong>Reiniciar draft</strong> conserva participantes y secretos, borra todos los picks y sortea un orden nuevo. <strong>Reiniciar torneo</strong> archiva la liga y abre una inscripción nueva con enlace nuevo. Ambos piden escribir REINICIAR y no se pueden deshacer.</p>
        </article>
        <article class="rule">
          <h2>Lo que no hace esta web</h2>
          <ul>
            <li>No simula combates ni calcula daño.</li>
            <li>No analiza coberturas ni roles.</li>
            <li>No recomienda picks ni construye equipos.</li>
          </ul>
        </article>
      </div>

      <div class="rules-callout">
        ${icon("info")}
        <p><strong>Proyecto fan sin ánimo de lucro.</strong> Pokémon y los nombres de sus personajes son marcas de Nintendo, Creatures Inc. y GAME FREAK inc. Sprites de Pokémon Showdown; las formas custom sin arte oficial están marcadas como aproximadas en la ficha.</p>
      </div>
    </div>
  `;
}

function renderArchiveListPage() {
  if (!S.archivedList) {
    return '<div class="loading-state" role="status"><span class="loading-state__mark"></span><p>Cargando el archivo…</p></div>';
  }
  return `
    <section class="page-hero band">
      <div class="band__inner page-hero__grid">
        <div>
          <p class="eyebrow"><span class="dot"></span>Archivo</p>
          <h1>Ligas anteriores.</h1>
          <p class="page-hero__copy">Cada liga archivada se conserva en modo lectura: equipos, picks e historial. No se puede restaurar; para volver a jugar, el admin crea una liga nueva.</p>
        </div>
        <div class="page-hero__stats">
          <div class="hero-stat"><strong>${S.archivedList.length}</strong><span>ligas</span></div>
        </div>
      </div>
    </section>
    <div class="archive-page">
      ${S.archivedList.length ? `
        <div class="archive-grid">
          ${S.archivedList.map((league) => `
            <a class="archive-card" href="#/archive/${escapeHTML(league.id)}">
              <span class="archive-card__eyebrow">${escapeHTML(league.season || "Sin temporada")}</span>
              <strong class="archive-card__name">${escapeHTML(league.name)}</strong>
              <span class="archive-card__meta">Archivada ${formatDate(league.archivedAt)} · ${league.rounds} rondas · ${league.budget} pts${league.minSpend === null ? " · sin mínimo" : ` · mínimo ${league.minSpend}`}</span>
              <span class="archive-card__link">Ver equipos ${icon("arrow-right")}</span>
            </a>
          `).join("")}
        </div>
      ` : `
        <div class="empty-state">
          <span class="empty-state__mark">${icon("archive")}</span>
          <h3>Todavía no hay ligas archivadas</h3>
          <p>Cuando el admin cierre una liga, aparecerá aquí con sus equipos y su historial.</p>
          <a class="btn btn--ghost" href="#/draft">Volver al draft</a>
        </div>
      `}
    </div>
  `;
}

function renderArchivedLeaguePage() {
  if (!S.league) {
    return '<div class="loading-state" role="status"><span class="loading-state__mark"></span><p>Cargando la liga archivada…</p></div>';
  }
  const config = settings();
  const teams = getTeams();
  const total = teams.reduce((sum, team) => sum + team.spent, 0);
  const valid = teams.filter(teamIsValid).length;
  return `
    <section class="page-hero band">
      <div class="band__inner page-hero__grid">
        <div>
          <p class="eyebrow"><span class="dot"></span>Archivo · ${escapeHTML(S.league.season || "Sin temporada")}</p>
          <h1>${escapeHTML(S.league.name)}</h1>
          <p class="page-hero__copy">Liga archivada y conservada en modo lectura. Los equipos, picks e historial no se pueden modificar ni restaurar.</p>
          <div class="hero-actions">
            <a class="btn btn--ghost" href="#/archive">${icon("arrow-left")} Volver al archivo</a>
            ${S.isAdmin ? `<button class="btn btn--green" type="button" data-action="new-league">Crear liga nueva ${icon("arrow-right")}</button>` : ""}
          </div>
        </div>
        <div class="page-hero__stats">
          <div class="hero-stat"><strong>${teams.length}</strong><span>equipos</span></div>
          <div class="hero-stat"><strong>${draftPicks().length}</strong><span>picks</span></div>
          <div class="hero-stat"><strong>${total}</strong><span>pts</span></div>
          <div class="hero-stat"><strong>${valid}</strong><span>válidos</span></div>
        </div>
      </div>
    </section>
    <div class="teams-page">
      <div class="teams-note" style="border-left-color:var(--green)">
        <span>${icon("archive")} <strong>Archivada.</strong> El historial completo se conserva en la base de datos; aquí se muestran los últimos movimientos del panel.</span>
        <span>${escapeHTML(config.rounds)} picks · ${escapeHTML(budgetRangeLabel(config))}${config.minSpend === null ? " · sin mínimo" : ""}</span>
      </div>
      <div class="team-grid">${teams.map((team) => renderTeamCard(team, { final: true })).join("")}</div>
      ${S.history.length ? `
        <section class="archive-history">
          <h2>Últimos movimientos</h2>
          ${renderHistory()}
        </section>
      ` : ""}
    </div>
  `;
}

/* --------------------------------------------------------------------------
   Admin y login
   -------------------------------------------------------------------------- */

function renderLoginPage() {
  const signedIn = Boolean(S.session);
  return `
    <div class="login-layout">
      <section class="login-panel">
        <div class="login-panel__top">
          <p class="eyebrow"><span class="dot"></span>Acceso reservado</p>
          <h1>Sala de control.</h1>
          <p class="login-panel__copy">El admin crea la liga, comparte el enlace, abre el draft, media los turnos, corrige y archiva. Los participantes no necesitan cuenta: solo un nombre y su secreto.</p>
        </div>
        <div class="login-panel__list">
          <p class="login-panel__item">${icon("shield")} Solo el admin puede modificar el estado de la liga.</p>
          <p class="login-panel__item">${icon("users")} Los nombres y el orden se bloquean al abrir el draft.</p>
          <p class="login-panel__item">${icon("archive")} Una liga activa a la vez; el resto queda archivado.</p>
        </div>
      </section>
      <section class="login-form-side">
        <div class="login-box">
          <p class="eyebrow login-box__eyebrow"><span class="dot"></span>Admin</p>
          <h2>Entrar</h2>
          <p class="login-box__intro">Usa la cuenta de Supabase Auth con la que se creó el administrador. No hay registro público desde esta pantalla.</p>
          ${signedIn && !S.isAdmin ? `
            <div class="login-warning">
              ${icon("alert")}
              <p>Has iniciado sesión como <strong>${escapeHTML(S.session.user.email || "una cuenta")}</strong>, pero esa cuenta no está en la tabla <code>admins</code>.</p>
            </div>
            <button class="btn btn--ghost btn--full" type="button" data-action="logout">Cerrar sesión</button>
          ` : `
            <form class="login-form" id="login-form" novalidate>
              <div class="field">
                <label class="field__label" for="login-user">Usuario o email</label>
                <input class="input" id="login-user" name="user" type="text" autocomplete="username" placeholder="admin o admin@example.com" required>
              </div>
              <div class="field">
                <label class="field__label" for="login-password">Contraseña</label>
                <input class="input" id="login-password" name="password" type="password" autocomplete="current-password" required>
              </div>
              <p class="form-error" data-login-error hidden></p>
              <button class="btn btn--primary btn--full" type="submit">Entrar ${icon("arrow-right")}</button>
            </form>
            <p class="login-hint">Las credenciales las gestiona Supabase Auth. La contraseña no viaja al JavaScript de la app.</p>
          `}
          <a class="login-back" href="#/draft">${icon("arrow-left")} Volver al draft</a>
        </div>
      </section>
    </div>
  `;
}

function renderRecoverPage() {
  const identityParticipant = S.identity && S.league && S.identity.leagueId === S.league.id
    ? S.participants.find((participant) => participant.id === S.identity.participantId)
    : null;
  const identityName = identityParticipant?.name || S.identity?.name || "tu identidad anterior";

  return `
    <div class="login-layout">
      <section class="login-panel">
        <div class="login-panel__top">
          <p class="eyebrow"><span class="dot"></span>Acceso de participante</p>
          <h1>Vuelve a tu sitio.</h1>
          <p class="login-panel__copy">No hay cuentas ni contraseñas: este navegador guarda tu secreto de participante. Si lo perdiste o cambiaste de dispositivo, pide al admin que genere uno nuevo y restáuralo aquí.</p>
        </div>
        <div class="login-panel__list">
          <p class="login-panel__item">${icon("key")} El secreto es personal: no lo compartas ni lo publiques.</p>
          <p class="login-panel__item">${icon("lock")} Solo sirve para elegir en tu turno; no da acceso al panel de admin.</p>
          <p class="login-panel__item">${icon("users")} Restaurar otro acceso reemplaza la identidad que guarda este navegador.</p>
        </div>
      </section>
      <section class="login-form-side">
        <div class="login-box">
          <p class="eyebrow login-box__eyebrow"><span class="dot"></span>Participante</p>
          <h2>Restaurar acceso</h2>
          <p class="login-box__intro">Pega el secreto que te dio el admin. Al confirmar, este navegador guardará esa identidad para el resto del draft.</p>
          ${S.identity ? `
            <div class="login-warning">
              ${icon("alert")}
              <p>Este navegador ya guarda una identidad como <strong>${escapeHTML(identityName)}</strong>. Si restauras otro secreto, la reemplazarás.</p>
            </div>
          ` : ""}
          <form class="login-form" id="recover-form" novalidate>
            <div class="field">
              <label class="field__label" for="recover-secret">Secreto</label>
              <input class="input" id="recover-secret" name="secret" type="text" autocomplete="off" spellcheck="false" placeholder="Pega el secreto que te dio el admin" value="${escapeHTML(S.recoverSecret)}">
            </div>
            <p class="form-error" data-recover-error hidden></p>
            <button class="btn btn--primary btn--full" type="submit">Restaurar acceso ${icon("arrow-right")}</button>
          </form>
          <a class="login-back" href="#/draft">${icon("arrow-left")} Volver al draft</a>
        </div>
      </section>
    </div>
  `;
}

/* --------------------------------------------------------------------------
   Editor de listas del admin
   -------------------------------------------------------------------------- */

function currentAdminTab() {
  if (!S.league) return "master";
  return S.adminTab === "master" ? "master" : "league";
}

function listTabReadonly() {
  return currentAdminTab() === "league"
    && Boolean(S.league)
    && S.league.status !== "registration";
}

function leagueCopyIsAdjusted(copy) {
  const master = masterEntryById(copy.id);
  if (!master) return false;
  return copy.name !== master.name
    || copy.price !== master.price
    || copy.isMega !== master.isMega
    || copy.baseSpecies !== master.baseSpecies
    || copy.sprite !== master.sprite
    || copy.types.join("|") !== master.types.join("|");
}

function listEditorRows() {
  const tab = currentAdminTab();
  const source = tab === "master" ? S.masterEntries : S.entries;
  let rows = [...source];
  if (tab === "master") {
    if (S.listFilter === "active") rows = rows.filter((entry) => !entry.retiredAt);
    else if (S.listFilter === "retired") rows = rows.filter((entry) => Boolean(entry.retiredAt));
  }
  const query = normalizeSearch(S.listQuery);
  if (query) rows = rows.filter((entry) => entry.haystack.includes(query));
  return rows.sort((a, b) => (a.order || 0) - (b.order || 0));
}

function listPriceMarkup(value) {
  return `<span class="list-editor__price"><strong>${Number(value) || 0}</strong><span>PTS</span></span>`;
}

function listRowMarkup(entry, tab) {
  const selected = S.listForm
    && S.listForm.source === tab
    && S.listForm.entryId === entry.id;
  const master = tab === "league" ? masterEntryById(entry.id) : entry;
  const detached = tab === "league" && !master;
  const retired = Boolean(master?.retiredAt);
  const adjusted = tab === "league" && master && leagueCopyIsAdjusted(entry);
  return `
    <button class="list-editor__row${selected ? " is-selected" : ""}${retired ? " is-retired" : ""}" id="list-row-${escapeHTML(entry.id)}" type="button" data-action="list-select" data-source="${tab}" data-id="${escapeHTML(entry.id)}">
      ${entrySprite(entry, { className: "list-editor__sprite" })}
      <span class="list-editor__rowmain">
        <strong>${escapeHTML(entry.name)}</strong>
        <small>${escapeHTML(typeNames(entry))}${detached ? " · solo en la liga" : adjusted ? " · ajustada" : ""}${retired ? " · retirada" : ""}</small>
      </span>
      ${listPriceMarkup(entry.price)}
      ${retired ? '<span class="list-editor__dot" title="Retirada de la maestra"></span>' : ""}
    </button>
  `;
}

function renderMasterHistory() {
  return `
    <details class="list-editor__history">
      <summary>Historial de la maestra · ${S.masterHistory.length === 1 ? "último cambio" : `últimos ${S.masterHistory.length} cambios`}</summary>
      ${S.masterHistory.length ? `
        <ol class="list-editor__history-list">
          ${S.masterHistory.map((item) => `
            <li>
              <span class="list-editor__history-action">${escapeHTML(item.action)}</span>
              <div>
                <p>${escapeHTML(item.summary)}</p>
                ${item.detail ? `<small>${escapeHTML(historyDetailText(item.detail))}</small>` : ""}
              </div>
              <span class="list-editor__history-time">${formatAgo(item.createdAt)}</span>
            </li>
          `).join("")}
        </ol>
      ` : '<p class="list-editor__empty-note">Todavía no hay cambios registrados.</p>'}
    </details>
  `;
}

function historyDetailText(detail) {
  if (!detail) return "";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.join(" · ");
  return Object.entries(detail)
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : value}`)
    .join(" · ");
}

function renderListEditor() {
  const tab = currentAdminTab();
  const readonly = listTabReadonly();
  const rows = listEditorRows();
  const total = tab === "master" ? S.masterEntries.length : S.entries.length;
  const counts = masterCounts();
  const retiredInCopy = S.entries.filter((entry) => masterEntryById(entry.id)?.retiredAt).length;
  const query = S.listQuery.trim();
  const filterLabel = tab === "master" ? "Filtrar por estado" : "Entradas de la liga";

  return `
    <section class="admin-card admin-card--wide admin-card--flush list-editor" aria-label="Editor de listas">
      <div class="list-editor__top">
        ${S.league ? `
          <div class="list-editor__tabs" role="tablist" aria-label="Listas">
            <button class="list-editor__tab" id="list-tab-league" type="button" role="tab" aria-selected="${tab === "league"}" data-action="list-tab" data-tab="league">Liga <span>${S.entries.length}</span></button>
            <button class="list-editor__tab" id="list-tab-master" type="button" role="tab" aria-selected="${tab === "master"}" data-action="list-tab" data-tab="master">Maestra <span>${S.masterEntries.length}</span></button>
          </div>
        ` : `
          <div class="list-editor__heading">
            <p class="list-editor__kicker">Editor</p>
            <h2 id="list-editor-title">Lista maestra</h2>
            <p>${counts.entryCount} activas · ${counts.retiredCount} ${counts.retiredCount === 1 ? "retirada" : "retiradas"}</p>
          </div>
        `}
        <div class="list-editor__actions">
          ${tab === "master" ? `<button class="btn btn--ghost btn--small" type="button" data-action="list-export">${icon("download")} Exportar lista maestra (JSON)</button>` : ""}
          ${tab === "league" && !readonly ? `<button class="btn btn--ghost btn--small" type="button" data-action="list-open-picker">${icon("plus")} Añadir desde la maestra</button>` : ""}
          ${readonly ? "" : `<button class="btn btn--primary btn--small" type="button" data-action="list-new">${icon("plus")} Nueva entrada</button>`}
        </div>
      </div>

      ${tab === "master" ? "" : renderListBanner()}

      <div class="list-editor__split">
        <div class="list-editor__list">
          <div class="list-editor__listhead">
            <label class="list-editor__search">
              ${icon("search")}
              <input class="input" id="list-search" type="search" value="${escapeHTML(S.listQuery)}" placeholder="Buscar por nombre, alias o tipo…" aria-label="Buscar entradas">
            </label>
            ${tab === "master" ? `
              <div class="list-editor__filters" role="group" aria-label="${filterLabel}">
                <button class="list-editor__filter" id="list-filter-all" type="button" data-action="list-filter" data-filter="all" aria-pressed="${S.listFilter === "all"}">Todas ${S.masterEntries.length}</button>
                <button class="list-editor__filter" id="list-filter-active" type="button" data-action="list-filter" data-filter="active" aria-pressed="${S.listFilter === "active"}">Activas ${counts.entryCount}</button>
                <button class="list-editor__filter" id="list-filter-retired" type="button" data-action="list-filter" data-filter="retired" aria-pressed="${S.listFilter === "retired"}">Retiradas ${counts.retiredCount}</button>
              </div>
            ` : `
              <div class="list-editor__meta">${S.entries.length} en la copia · ${retiredInCopy} con aviso · ${rows.length} visibles</div>
            `}
            <div class="list-editor__count">${rows.length} de ${total}</div>
          </div>
          <div class="list-editor__rows">
            ${rows.length
              ? rows.map((entry) => listRowMarkup(entry, tab)).join("")
              : `<p class="list-editor__empty-note">${query ? `No hay entradas que coincidan con «${escapeHTML(query)}».` : "No hay entradas en esta vista."}</p>`}
          </div>
        </div>

        <section class="list-editor__panel" aria-labelledby="list-panel-title">
          ${S.listForm ? renderListForm() : `
            <div class="list-editor__emptypanel">
              ${entrySprite({ name: "?", types: [], sprite: "" })}
              <div>
                <h2 id="list-panel-title">Elige una entrada</h2>
                <p>La ficha se abre aquí, sin modales. Selecciona una fila para editarla o crea una entrada nueva.</p>
              </div>
            </div>
          `}
        </section>
      </div>

      ${tab === "master" ? renderMasterHistory() : ""}
    </section>
  `;
}

function renderListBanner() {
  if (!S.league) return "";
  if (S.league.status === "registration") {
    return `
      <div class="list-editor__banner is-ok">
        ${icon("check")}
        <div><strong>Inscripción abierta.</strong> Puedes ajustar precios, nombres y entradas de esta liga hasta que abras el draft. Los cambios de la maestra no tocan las ligas ya creadas.</div>
      </div>
    `;
  }
  return `
    <div class="list-editor__banner is-locked">
      ${icon("lock")}
      <div><strong>Lista congelada.</strong> El draft ya no está en inscripción: los precios y las entradas de esta liga no se editan. La maestra sigue disponible para la próxima liga.</div>
    </div>
  `;
}

function listSaveLabel(form) {
  if (form.source === "league" && form.mode === "edit") {
    return form.saveToMaster ? "Guardar en liga y maestra" : "Guardar solo en la liga";
  }
  return form.mode === "new" ? "Crear entrada" : "Guardar cambios";
}

function renderListSaveControl(form) {
  if (form.source !== "league" || form.mode === "new") {
    return `<span class="list-form__note">${form.source === "league" && form.mode === "new" ? "Se creará en la maestra y se copiará a esta liga." : "Los errores del servidor se muestran en la ficha."}</span>`;
  }
  const disabled = form.masterRetired || form.masterMissing || form.readonly;
  const note = form.masterMissing
    ? "Ya no está en la maestra: solo en esta liga."
    : form.masterRetired
      ? "Retirada en la maestra: solo en esta liga."
      : "Solo en esta liga si lo desmarcas.";
  return `
    <label class="list-form__check${disabled ? " is-disabled" : ""}">
      <input type="checkbox" name="saveToMaster" ${form.saveToMaster ? "checked" : ""} ${disabled ? "disabled" : ""}>
      <span>
        <strong>Guardar también en la lista maestra</strong>
        <small>${note}</small>
      </span>
    </label>
  `;
}

function renderListForm() {
  const form = S.listForm;
  const values = form.values;
  const errors = form.errors || {};
  const tab = form.source;
  const readonly = form.readonly;
  const master = tab === "master" ? masterEntryById(form.entryId) : masterEntryById(form.entryId);
  const leagueEntry = tab === "league" && form.mode === "edit"
    ? S.entries.find((entry) => entry.id === form.entryId)
    : null;
  const masterMissing = Boolean(form.masterMissing);
  const displayOrder = (tab === "league" ? leagueEntry?.order : null) ?? master?.order ?? 0;
  const statusLabel = masterMissing
    ? "Solo en esta liga"
    : form.retiredAt
      ? tab === "league" ? "Retirada en la maestra" : "Retirada"
      : "Activa";
  const styleSets = tab === "master" ? master?.styleSets || [] : form.styleSets || master?.styleSets || [];
  const canEditTypes = !styleSets.length && !readonly;
  const title = form.mode === "new"
    ? tab === "league" ? "Nueva entrada en la liga" : "Nueva entrada en la maestra"
    : values.name || master?.name || "Entrada";
  const preview = {
    name: values.name || "Nueva entrada",
    types: values.types,
    sprite: values.sprite,
    isMega: values.isMega,
  };
  const maxPrice = tab === "league" ? S.league?.budget || 100 : 999;
  const aliases = tab === "master"
    ? master?.aliases || []
    : S.entries.find((entry) => entry.id === form.entryId)?.aliases || [];

  return `
    <div class="list-editor__panelhead">
      <div>
        <p class="list-editor__kicker">${form.mode === "new" ? "Alta" : "Edición"} · ${tab === "master" ? "Maestra" : "Liga"}</p>
        <h2 id="list-panel-title">${escapeHTML(title)}</h2>
      </div>
      <button class="icon-btn" type="button" data-action="list-close-form" aria-label="Cerrar ficha">${icon("close")}</button>
    </div>

    <div class="list-editor__formscroll">
      <div id="list-form" class="list-form">
        ${form.mode === "new" && tab === "league" ? `<div class="list-form__note-box"><strong>Se creará en la lista maestra y se copiará a esta liga.</strong> Una entrada de liga siempre nace de la maestra.</div>` : ""}
        ${form.masterRetired ? `<div class="list-form__banner is-warn">${icon("alert")}<div><strong>${escapeHTML(master?.name || values.name)} está retirada en la maestra.</strong> Esta copia de la liga sigue existiendo, pero no puedes guardar cambios en la maestra. Elige «Guardar solo en la liga» o restáurala desde la pestaña Maestra.</div></div>` : ""}
        ${masterMissing ? `<div class="list-form__banner is-warn">${icon("alert")}<div><strong>${escapeHTML(values.name)} ya no está en la lista maestra.</strong> Esta copia se conserva en la liga, pero solo puedes guardar cambios en la liga.</div></div>` : ""}
        ${readonly ? `<div class="list-form__banner is-locked">${icon("lock")}<div><strong>Lista congelada.</strong> La liga salió de la inscripción; los campos son de solo lectura.</div></div>` : ""}
        ${errors._ ? `<div class="form-error">${icon("alert")}<span>${escapeHTML(errors._)}</span></div>` : ""}

        <div class="list-form__preview">
          ${entrySprite(preview, { className: "list-form__preview-sprite" })}
          <div>
            <h3>${escapeHTML(title)}</h3>
            <p>${form.mode === "new" ? "Los datos se validan al guardar" : `Entrada #${String(displayOrder).padStart(3, "0")} · ${statusLabel}`}</p>
            <div class="list-form__types">${values.types.length ? values.types.map((typeId) => typeTag(typeId)).join("") : '<span class="list-form__muted">Sin tipos</span>'}</div>
          </div>
          ${listPriceMarkup(values.price || 0)}
        </div>

        <div class="field">
          <label class="field__label" for="list-name">Nombre</label>
          <input class="input${errors.name ? " is-invalid" : ""}" id="list-name" name="name" type="text" maxlength="100" value="${escapeHTML(values.name)}" ${readonly ? "disabled" : ""} aria-invalid="${Boolean(errors.name)}">
          ${errors.name ? `<span class="list-form__error">${escapeHTML(errors.name)}</span>` : '<span class="list-form__hint">El nombre anterior se guarda como alias si cambias el actual.</span>'}
        </div>

        <div class="list-form__pair">
          <div class="field">
            <label class="field__label" for="list-price">Precio</label>
            <input class="input${errors.price ? " is-invalid" : ""}" id="list-price" name="price" type="number" min="1" max="${maxPrice}" value="${escapeHTML(values.price)}" ${readonly ? "disabled" : ""} aria-invalid="${Boolean(errors.price)}">
            ${errors.price ? `<span class="list-form__error">${escapeHTML(errors.price)}</span>` : `<span class="list-form__hint">Entre 1 y ${maxPrice} pts.${tab === "league" && master ? ` En la maestra: ${master.price} pts.` : ""}</span>`}
          </div>
          <div class="field">
            <label class="field__label" for="list-base">Especie base</label>
            <input class="input${errors.baseSpecies ? " is-invalid" : ""}" id="list-base" name="baseSpecies" type="text" maxlength="100" value="${escapeHTML(values.baseSpecies)}" ${readonly ? "disabled" : ""} aria-invalid="${Boolean(errors.baseSpecies)}">
            ${errors.baseSpecies ? `<span class="list-form__error">${escapeHTML(errors.baseSpecies)}</span>` : '<span class="list-form__hint">La especie de la que sale esta entrada.</span>'}
          </div>
        </div>

        <div class="field">
          <span class="field__label">Tipos <span class="list-form__typecount">· ${values.types.length} de 2</span></span>
          ${styleSets.length ? `<div class="list-form__note-box">Oricorio tiene cuatro formas con tipos fijos. En esta ronda no se editan desde aquí; se conservan los tipos de la entrada.</div>` : ""}
          <div class="list-form__types">
            ${S.catalog.types.map((type) => `
              <button class="type-chip" id="list-type-${escapeHTML(type.id)}" type="button" style="${typeStyle(type.id)}" data-action="list-toggle-type" data-type="${escapeHTML(type.id)}" aria-pressed="${values.types.includes(type.id)}" ${canEditTypes ? "" : "disabled"}>${escapeHTML(type.name)}</button>
            `).join("")}
          </div>
          ${errors.types ? `<span class="list-form__error">${escapeHTML(errors.types)}</span>` : ""}
        </div>

        <label class="list-form__mega">
          <input type="checkbox" name="isMega" ${values.isMega ? "checked" : ""} ${readonly ? "disabled" : ""}>
          <span><strong>Es una Mega</strong><small>Se marcará como Mega en la lista y contará para el límite del equipo.</small></span>
        </label>

        <div class="field">
          <label class="field__label" for="list-sprite">Sprite (URL)</label>
          <input class="input${errors.sprite ? " is-invalid" : ""}" id="list-sprite" name="sprite" type="text" value="${escapeHTML(values.sprite)}" placeholder="assets/sprites/pokemon.png" ${readonly ? "disabled" : ""} aria-invalid="${Boolean(errors.sprite)}">
          ${errors.sprite ? `<span class="list-form__error">${escapeHTML(errors.sprite)}</span>` : '<span class="list-form__hint">Sin subida de imágenes: solo URL. Si falla, la tarjeta muestra la inicial.</span>'}
        </div>

        ${aliases.length ? `
          <div class="list-form__note-box">
            <strong>Alias de búsqueda:</strong>
            ${aliases.map((alias) => `<span class="list-form__alias">${escapeHTML(alias)}</span>`).join(" ")}
          </div>
        ` : ""}
      </div>
    </div>

    <div class="list-editor__formfoot">
      ${readonly ? `
        <div class="list-form__actions">
          <span class="list-form__note">Solo lectura: la lista se congeló al abrir el draft.</span>
          <div class="list-form__buttons">
            <button class="btn btn--ghost btn--small" type="button" data-action="list-close-form">Cerrar</button>
          </div>
        </div>
      ` : `
        <div class="list-form__actions">
          <div class="list-form__side">
            ${renderListSaveControl(form)}
            ${tab === "master" && form.mode === "edit" ? (form.retiredAt
              ? `<button class="btn btn--ghost btn--small" type="button" data-action="list-restore" data-id="${escapeHTML(form.entryId)}">${icon("undo")} Restaurar</button>`
              : `<button class="btn btn--ghost btn--small" type="button" data-action="list-retire" data-id="${escapeHTML(form.entryId)}">${icon("archive")} Retirar</button>`) : ""}
            ${tab === "league" && form.mode === "edit" ? `<button class="btn btn--danger btn--small" type="button" data-action="list-remove-league" data-id="${escapeHTML(form.entryId)}">${icon("trash")} Quitar de la liga</button>` : ""}
          </div>
          <div class="list-form__buttons">
            <button class="btn btn--ghost btn--small" type="button" data-action="list-close-form">Cancelar</button>
            <button class="btn btn--primary btn--small" type="button" data-action="list-save" id="list-save-label">${escapeHTML(listSaveLabel(form))}</button>
          </div>
        </div>
      `}
    </div>
  `;
}

function blankListValues(source) {
  return {
    name: "",
    price: source === "league" && S.league ? Math.min(10, S.league.budget) : 10,
    types: [],
    isMega: false,
    baseSpecies: "",
    sprite: "",
    spriteApproximate: false,
  };
}

function openListForm({ mode, source, entryId = null }) {
  if (source === "league" && !S.league) source = "master";
  let values = blankListValues(source);
  let styleSets = [];
  let retiredAt = null;
  let masterRetired = false;
  let masterMissing = false;

  if (mode === "edit") {
    const entry = source === "master"
      ? masterEntryById(entryId)
      : S.entries.find((item) => item.id === entryId);
    if (!entry) return;
    values = {
      name: entry.name,
      price: entry.price,
      types: [...entry.types],
      isMega: entry.isMega,
      baseSpecies: entry.baseSpecies,
      sprite: entry.sprite,
      spriteApproximate: Boolean(entry.spriteApproximate),
    };
    styleSets = entry.styleSets || [];
    if (source === "master") {
      retiredAt = entry.retiredAt;
    } else {
      const master = masterEntryById(entryId);
      styleSets = master?.styleSets || entry.styleSets || [];
      masterRetired = Boolean(master?.retiredAt);
      masterMissing = !master;
      retiredAt = master?.retiredAt || null;
    }
  }

  const readonly = source === "league"
    && Boolean(S.league)
    && S.league.status !== "registration";

  S.adminTab = source;
  S.listForm = {
    mode,
    source,
    entryId: mode === "edit" ? entryId : null,
    values,
    errors: {},
    readonly,
    saveToMaster: source === "league" && mode === "edit" && !masterRetired && !masterMissing,
    masterRetired,
    masterMissing,
    retiredAt,
    styleSets,
    originalSprite: values.sprite,
  };
  render();
  if (window.matchMedia("(max-width: 860px)").matches) {
    window.setTimeout(() => {
      $(".list-editor__panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  }
}

function closeListForm() {
  S.listForm = null;
  render();
}

function syncListFormValues() {
  if (!S.listForm) return;
  const values = listFormValuesFromDom();
  if (!values) return;
  Object.assign(S.listForm.values, {
    name: values.name,
    price: values.price,
    baseSpecies: values.baseSpecies,
    sprite: values.sprite,
    isMega: values.isMega,
  });
  S.listForm.saveToMaster = values.saveToMaster;
}

function listFormValuesFromDom() {
  const formNode = $("#list-form");
  if (!formNode) return null;
  return {
    name: formNode.querySelector('[name="name"]')?.value.trim() || "",
    price: Number(formNode.querySelector('[name="price"]')?.value),
    baseSpecies: formNode.querySelector('[name="baseSpecies"]')?.value.trim() || "",
    sprite: formNode.querySelector('[name="sprite"]')?.value.trim() || "",
    isMega: Boolean(formNode.querySelector('[name="isMega"]')?.checked),
    saveToMaster: Boolean(document.querySelector('[name="saveToMaster"]')?.checked),
  };
}

function validateListForm(form, values) {
  const errors = {};
  const maxPrice = form.source === "league" ? S.league?.budget || 100 : 999;
  if (values.name.length < 1 || values.name.length > 100) {
    errors.name = "El nombre debe tener entre 1 y 100 caracteres.";
  }
  if (!Number.isInteger(values.price) || values.price < 1 || values.price > maxPrice) {
    errors.price = `El precio debe ser un número entero entre 1 y ${maxPrice}.`;
  }
  if (form.values.types.length < 1 || form.values.types.length > 2) {
    errors.types = "Elige uno o dos tipos.";
  }
  if (values.isMega && !values.baseSpecies) {
    errors.baseSpecies = "Una Mega necesita una especie base.";
  }
  if (values.sprite && !/^(https?:\/\/|\/|assets\/)/i.test(values.sprite)) {
    errors.sprite = "El sprite debe ser una URL http(s) o una ruta relativa.";
  }
  return errors;
}

async function saveListForm() {
  if (!S.listForm) return;
  const form = S.listForm;
  const values = listFormValuesFromDom();
  if (!values) return;
  Object.assign(form.values, {
    name: values.name,
    price: values.price,
    baseSpecies: values.baseSpecies,
    sprite: values.sprite,
    isMega: values.isMega,
  });
  form.saveToMaster = values.saveToMaster;
  const errors = validateListForm(form, values);
  form.errors = errors;
  if (Object.keys(errors).length) {
    render();
    const first = Object.keys(errors)[0];
    $("#list-form")?.querySelector(`[name="${first}"]`)?.focus();
    return;
  }

  const button = $("#list-save-label");
  if (button) button.disabled = true;
  const spriteApproximate = values.sprite === form.originalSprite
    ? Boolean(form.values.spriteApproximate)
    : false;
  const payload = {
    p_name: values.name,
    p_price: values.price,
    p_types: form.values.types,
    p_is_mega: values.isMega,
    p_base_species: values.baseSpecies,
    p_sprite: values.sprite || null,
    p_sprite_approximate: spriteApproximate,
  };

  try {
    let result;
    if (form.source === "master") {
      if (form.mode === "new") {
        result = await supabase.rpc("admin_create_entry", { ...payload, p_league_id: null });
      } else {
        result = await supabase.rpc("admin_update_entry", { ...payload, p_entry_id: form.entryId });
      }
    } else if (form.mode === "new") {
      result = await supabase.rpc("admin_create_entry", { ...payload, p_league_id: S.league.id });
    } else {
      result = await supabase.rpc("admin_update_league_entry", {
        ...payload,
        p_league_id: S.league.id,
        p_entry_id: form.entryId,
        p_save_to_master: values.saveToMaster,
      });
    }
    if (result.error) throw result.error;

    const entryId = result.data?.entry?.id
      || result.data?.league_entry?.entry_id
      || form.entryId;
    await refresh();
    if (entryId) {
      const source = form.source === "league" && S.league ? "league" : "master";
      openListForm({ mode: "edit", source, entryId });
    } else {
      S.listForm = null;
      render();
    }
    showToast(form.mode === "new" ? "Entrada creada." : "Entrada actualizada.");
  } catch (error) {
    const message = errorMessage(error);
    form.errors = { _: message };
    render();
    showToast(message);
  }
}

async function toggleListType(typeId) {
  if (!S.listForm || S.listForm.readonly) return;
  if (S.listForm.styleSets.length) return;
  syncListFormValues();
  const types = S.listForm.values.types;
  const index = types.indexOf(typeId);
  if (index >= 0) {
    types.splice(index, 1);
  } else {
    if (types.length >= 2) {
      showToast("Una entrada solo puede tener dos tipos.");
      return;
    }
    types.push(typeId);
  }
  S.listForm.errors = {};
  render();
}

async function openListPicker() {
  if (!S.league || S.league.status !== "registration") return;
  syncListFormValues();
  S.pickerQuery = "";
  openModal({
    title: "Añadir a la liga",
    wide: true,
    body: renderListPickerBody(),
    actions: [{ label: "Cerrar", variant: "ghost", action: "close" }],
  });
}

function pickerCandidates() {
  const inLeague = new Set(S.entries.map((entry) => entry.id));
  const available = activeMasterEntries().filter((entry) => !inLeague.has(entry.id));
  const query = normalizeSearch(S.pickerQuery);
  const rows = query ? available.filter((entry) => entry.haystack.includes(query)) : available;
  return { available, rows: rows.sort((a, b) => a.order - b.order) };
}

function renderListPickerBody() {
  const { available, rows } = pickerCandidates();
  const query = S.pickerQuery.trim();
  return `
    <div class="list-picker">
      <label class="list-editor__search">
        ${icon("search")}
        <input class="input" id="list-picker-search" type="search" value="${escapeHTML(S.pickerQuery)}" placeholder="Buscar por nombre, alias o tipo…" aria-label="Buscar entradas para añadir" autofocus>
      </label>
      <div class="list-picker__meta">
        <span id="list-picker-count">${rows.length} de ${available.length}</span>
        <span>Solo entradas activas que aún no están en la copia.</span>
      </div>
      <div class="list-picker__results" id="list-picker-results">
        ${rows.length ? rows.map((entry) => {
          const tooExpensive = S.league && entry.price > S.league.budget;
          return `
          <div class="list-picker__row">
            ${entrySprite(entry, { className: "list-picker__sprite" })}
            <div>
              <strong>${escapeHTML(entry.name)}</strong>
              <small>${escapeHTML(typeNames(entry))} · ${entry.price} pts · #${String(entry.order).padStart(3, "0")}${tooExpensive ? ` · no cabe en ${S.league.budget} pts` : ""}</small>
            </div>
            <button class="btn btn--green btn--small" type="button" data-action="list-picker-add" data-id="${escapeHTML(entry.id)}" ${tooExpensive ? "disabled" : ""}>${tooExpensive ? "No cabe" : "Añadir"}</button>
          </div>
        `;
        }).join("") : `<div class="list-picker__empty">${query ? `No hay entradas que coincidan con «${escapeHTML(query)}».` : "No quedan entradas activas por añadir."}</div>`}
      </div>
    </div>
  `;
}

function refreshListPickerBody() {
  const body = $("#modal-body");
  if (!body || !$("#list-picker-results")) return;
  body.innerHTML = renderListPickerBody();
  const input = $("#list-picker-search");
  if (input) {
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }
}

async function addEntryToLeague(entryId) {
  if (!S.league || S.league.status !== "registration") return;
  try {
    const { error } = await supabase.rpc("admin_add_league_entry", {
      p_league_id: S.league.id,
      p_entry_id: entryId,
    });
    if (error) throw error;
    await refresh();
    refreshListPickerBody();
    showToast("Entrada añadida a la liga.");
  } catch (error) {
    showToast(errorMessage(error));
    await refresh();
    refreshListPickerBody();
  }
}

function openRetireEntryDialog(entryId) {
  const entry = masterEntryById(entryId);
  if (!entry) return;
  openConfirm({
    title: "Retirar entrada",
    body: `<p><strong>${escapeHTML(entry.name)}</strong> dejará de estar disponible para nuevas ligas y desaparecerá de la vista pública. No se borra: se conserva en la maestra y en las copias existentes.</p>`,
    confirmLabel: "Retirar entrada",
    danger: true,
    onConfirm: async () => {
      try {
        const { error } = await supabase.rpc("admin_retire_entry", { p_entry_id: entryId });
        if (error) throw error;
        closeModal();
        await refresh();
        openListForm({ mode: "edit", source: "master", entryId });
        showToast("Entrada retirada de la lista maestra.");
      } catch (error) {
        closeModal();
        const message = errorMessage(error);
        if (S.listForm?.entryId === entryId) {
          S.listForm.errors = { _: message };
          render();
        }
        showToast(message);
      }
    },
  });
}

function openRestoreEntryDialog(entryId) {
  const entry = masterEntryById(entryId);
  if (!entry) return;
  openConfirm({
    title: "Restaurar entrada",
    body: `<p><strong>${escapeHTML(entry.name)}</strong> volverá a estar activa para nuevas ligas. Si otra entrada activa usa su nombre, la restauración se rechaza y tendrás que renombrarla antes.</p>`,
    confirmLabel: "Restaurar entrada",
    onConfirm: async () => {
      try {
        const { error } = await supabase.rpc("admin_restore_entry", { p_entry_id: entryId });
        if (error) throw error;
        closeModal();
        await refresh();
        openListForm({ mode: "edit", source: "master", entryId });
        showToast("Entrada restaurada.");
      } catch (error) {
        closeModal();
        const message = errorMessage(error);
        if (S.listForm?.entryId === entryId) {
          S.listForm.errors = { _: message };
          render();
        }
        showToast(message);
      }
    },
  });
}

function openRemoveLeagueEntryDialog(entryId) {
  const entry = S.entries.find((item) => item.id === entryId);
  if (!entry || !S.league || S.league.status !== "registration") return;
  openConfirm({
    title: "Quitar de la liga",
    body: `<p><strong>${escapeHTML(entry.name)}</strong> se borrará de la copia de esta liga. Es un borrado real, solo durante la inscripción, y queda registrado en el historial. La lista maestra no cambia.</p>`,
    confirmLabel: "Quitar de la liga",
    danger: true,
    onConfirm: async () => {
      try {
        const { error } = await supabase.rpc("admin_remove_league_entry", {
          p_league_id: S.league.id,
          p_entry_id: entryId,
        });
        if (error) throw error;
        closeModal();
        S.listForm = null;
        await refresh();
        render();
        showToast("Entrada quitada de la liga.");
      } catch (error) {
        closeModal();
        const message = errorMessage(error);
        if (S.listForm?.entryId === entryId) {
          S.listForm.errors = { _: message };
          render();
        }
        showToast(message);
      }
    },
  });
}

function exportMasterList() {
  const counts = masterCounts();
  const meta = S.catalog.meta;
  const serverMeta = S.datasetMeta || {};
  const fallback = new Date().toISOString();
  const entries = [...S.masterEntries]
    .sort((a, b) => a.order - b.order)
    .map((entry) => {
      const row = {
        id: entry.id,
        name: entry.name,
        order: entry.order,
        price: entry.price,
        types: [...entry.types],
        isMega: entry.isMega,
        baseSpecies: entry.baseSpecies,
        aliases: [...entry.aliases],
        sprite: entry.sprite || null,
        spriteApproximate: entry.spriteApproximate,
        retiredAt: entry.retiredAt || null,
        createdAt: entry.createdAt || fallback,
        updatedAt: entry.updatedAt || entry.createdAt || fallback,
      };
      if (entry.styleSets.length) {
        row.typeSets = entry.styleSets.map((typeSet) => ({
          label: typeSet.label,
          types: [...typeSet.types],
        }));
      }
      return row;
    });

  const payload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    dataVersion: serverMeta.data_version || meta.dataVersion,
    meta: {
      product: meta.product,
      format: meta.format,
      rounds: serverMeta.rounds ?? meta.rounds,
      budget: serverMeta.budget ?? meta.budget,
      minSpend: serverMeta.budget === undefined ? meta.minSpend : serverMeta.min_spend,
      minParticipants: serverMeta.min_participants ?? meta.minParticipants,
    },
    types: S.catalog.types,
    entries,
  };

  const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const date = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `lista-maestra-${date}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Exportadas ${counts.entryCount} activas y ${counts.retiredCount} retiradas.`);
}

function renderAdminPage() {
  if (!S.league) {
    return `
      <section class="admin-hero band">
        <div class="band__inner admin-hero__grid">
          <div>
            <p class="eyebrow"><span class="dot"></span>Sala de control</p>
            <h1>Sin liga activa</h1>
            <div class="admin-hero__meta"><span>${icon("check")} Admin verificado</span><span>${icon("archive")} ${S.archivedList?.length || "—"} ligas archivadas</span></div>
          </div>
          <div class="admin-hero__actions">
            <button class="btn btn--primary btn--small" type="button" data-action="new-league">Crear liga ${icon("arrow-right")}</button>
            <a class="btn btn--ghost btn--small" href="#/archive">Ver archivo</a>
            <button class="btn btn--ghost btn--small" type="button" data-action="logout">Cerrar sesión</button>
          </div>
        </div>
      </section>
      <div class="admin-layout">
        <section class="admin-card admin-card--wide">
          <div class="admin-card__head"><h2>Empezar</h2><span>Una liga a la vez</span></div>
          <p class="danger-copy">Crea la liga y comparte el enlace de invitación. Al crearla se copia la lista maestra; sus precios se pueden ajustar durante la inscripción y se congelan al abrir el draft.</p>
          <div class="admin-actions">
            <button class="btn btn--green btn--small" type="button" data-action="new-league">Crear liga ${icon("arrow-right")}</button>
            <a class="btn btn--ghost btn--small" href="#/draft">Ver la lista</a>
          </div>
        </section>
        ${renderListEditor()}
      </div>
    `;
  }

  const config = settings();
  const teams = getTeams();
  const total = teams.reduce((sum, team) => sum + team.spent, 0);
  const validCount = teams.filter(teamIsValid).length;
  const turn = getCurrentTurn();
  const turnTeam = turn ? getTeam(turn.participantId) : null;
  const draft = draftPicks();
  const lastPick = [...draft].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0] || null;
  const lastEntry = lastPick ? getLeagueEntry(lastPick.leagueEntryId) : null;
  const lastParticipant = lastPick ? getParticipant(lastPick.participantId) : null;
  const final = S.league.status === "final";
  const draftStatus = S.league.status === "draft";
  const expectedPicks = S.participants.length * config.rounds;

  return `
    <section class="admin-hero band">
      <div class="band__inner admin-hero__grid">
        <div>
          <p class="eyebrow"><span class="dot"></span>Sala de control</p>
          <h1>${escapeHTML(S.league.name)}</h1>
          <div class="admin-hero__meta">
            <span>${icon("check")} ${STATUS_LABEL[S.league.status]}</span>
            <span>${icon("users")} ${S.participants.length} participantes</span>
            <span>${icon("star")} ${draft.length} de ${expectedPicks || "—"} picks</span>
            <span>${S.league.paused && draftStatus ? "Pausado" : S.online ? "Sincronizado" : "Sin tiempo real"}</span>
          </div>
        </div>
        <div class="admin-hero__actions">
          <a class="btn btn--primary btn--small" href="#/draft">Ver draft ${icon("arrow-right")}</a>
          <a class="btn btn--ghost btn--small" href="#/teams">Ver equipos</a>
          <button class="btn btn--ghost btn--small" type="button" data-action="logout">Cerrar sesión</button>
        </div>
      </div>
    </section>
    <div class="admin-layout">
      ${renderListEditor()}
      <section class="admin-card">
        <div class="admin-card__head"><h2>Ahora mismo</h2><span>${STATUS_LABEL[S.league.status]}</span></div>
        ${S.league.status === "registration" ? `
          <div class="admin-now">
            <div>
              <p class="admin-now__eyebrow">Inscripción abierta</p>
              <p class="admin-now__name" style="font-size:clamp(1.8rem,3vw,2.6rem)">${S.participants.length} <span style="font-size:1rem;color:var(--ink-soft)">de ${config.maxParticipants} plazas</span></p>
              <p class="admin-now__meta"><span>Mínimo 8</span><span>La inscripción se cierra al abrir el draft</span></p>
            </div>
            <div class="admin-now__pick"><span>Plazas</span><strong>${S.participants.length}</strong><small>de ${config.maxParticipants}</small></div>
          </div>
          <div class="admin-actions">
            <button class="btn btn--green btn--small" type="button" data-action="start-draft"${S.participants.length < 8 ? " disabled" : ""}>Abrir el draft ${icon("arrow-right")}</button>
            <span class="form-hint" style="align-self:center">${S.participants.length < 8 ? `Faltan ${8 - S.participants.length} participantes para poder abrir.` : "Se sorteará el orden y se cerrará la inscripción."}</span>
          </div>
        ` : draftStatus ? `
          <div class="admin-now">
            <div>
              <p class="admin-now__eyebrow">${S.league.paused ? "Draft pausado" : S.league.phase === "penalty" ? "Fase de penalización" : "En el reloj"}</p>
              <p class="admin-now__name">${escapeHTML(turnTeam ? turnTeam.participant.name : "—")}</p>
              <p class="admin-now__meta">
                <span>${turn?.kind === "penalty" ? `Repesca ronda ${turn.round}` : `Pick ${turn?.pickNumber || "—"} de ${S.order.length}`}</span>
                <span>${turn ? `Ronda ${turn.round} de ${config.rounds}` : ""}</span>
                <span>${turnTeam ? `${turnTeam.count} de ${config.rounds} Pokémon` : ""}</span>
                <span>${turnTeam ? `${turnTeam.spent} pts gastados` : ""}</span>
              </p>
            </div>
            <div class="admin-now__pick"><span>${turn?.kind === "penalty" ? "Repesca" : "Pick"}</span><strong>${turn?.kind === "penalty" ? "P" : String(turn?.pickNumber || 0).padStart(2, "0")}</strong><small>${turn?.kind === "penalty" ? `ronda ${turn.round}` : `de ${S.order.length}`}</small></div>
          </div>
          <div class="admin-actions">
            <button class="btn btn--green btn--small" type="button" data-action="focus-pool">${icon("plus")} Elegir por el turno</button>
            <button class="btn btn--ghost btn--small" type="button" data-action="toggle-pause">${icon(S.league.paused ? "play" : "pause")} ${S.league.paused ? "Reanudar" : "Pausar"}</button>
            <button class="btn btn--ghost btn--small" type="button" data-action="undo"${draft.length ? "" : " disabled"}>${icon("undo")} Deshacer último</button>
            <button class="btn btn--ghost btn--small" type="button" data-action="remove-pick">${icon("trash")} Quitar un pick</button>
          </div>
          <p class="form-hint" style="margin-top:10px">${lastEntry ? `Último: <strong>${escapeHTML(lastEntry.name)}</strong> para ${escapeHTML(lastParticipant?.name || "—")} · ${lastPick.price} pts` : "Todavía no hay picks registrados."}</p>
        ` : final ? `
          <div class="admin-now">
            <div>
              <p class="admin-now__eyebrow">Draft completado</p>
              <p class="admin-now__name" style="font-size:clamp(1.8rem,3vw,2.7rem)">${draft.length} picks</p>
              <p class="admin-now__meta"><span>${teams.length} equipos</span><span>${total} pts en juego</span><span>${validCount} de ${teams.length} válidos</span></p>
            </div>
            <div class="admin-now__pick" style="background:var(--green-soft);border-color:var(--green)"><span>Válidos</span><strong>${validCount}</strong><small>de ${teams.length}</small></div>
          </div>
          <div class="admin-actions">
            <a class="btn btn--green btn--small" href="#/teams">Revisar equipos ${icon("arrow-right")}</a>
            <button class="btn btn--ghost btn--small" type="button" data-action="remove-pick">${icon("trash")} Quitar un pick</button>
            <button class="btn btn--danger btn--small" type="button" data-action="archive">${icon("archive")} Archivar liga</button>
          </div>
        ` : ""}
      </section>

      ${renderAdminSettingsCard({ adminCard: true })}

      <section class="admin-card">
        <div class="admin-card__head"><h2>Invitación</h2><span>${S.league.status === "registration" ? "Abierta" : "Cerrada"}</span></div>
        ${renderAdminInvite()}
      </section>

      <section class="admin-card admin-card--wide">
        <div class="admin-card__head"><h2>Participantes <span>${S.participants.length} de ${config.maxParticipants}</span></h2><span>${S.league.status === "registration" ? "Puedes renombrar o eliminar" : "Nombres bloqueados; puedes regenerar secretos"}</span></div>
        ${renderParticipantsTable()}
      </section>

      <section class="admin-card admin-card--wide">
        <div class="admin-card__head"><h2>Picks recientes</h2><span>${draft.length} en total</span></div>
        ${renderAdminPicks()}
      </section>

      <section class="admin-card">
        <div class="admin-card__head"><h2>Historial</h2><span>Últimos 20</span></div>
        ${renderHistory()}
      </section>

      ${S.league.status === "registration" ? `
        <section class="admin-card danger-card">
          <div class="admin-card__head"><h2>Cancelar liga</h2><span>Inscripción</span></div>
          <p class="danger-copy">Archiva esta liga y libera el hueco para crear otra. Se conservan participantes, picks e historial en el archivo; no se puede restaurar desde la app.</p>
          <div class="danger-actions">
            <button class="danger-action" type="button" data-action="cancel-league">
              <strong>Cancelar liga</strong>
              <span>Pide escribir CANCELAR. El enlace deja de funcionar y podrás crear una liga nueva.</span>
            </button>
          </div>
        </section>
      ` : ""}

      ${(draftStatus || final) ? `
        <section class="admin-card danger-card">
          <div class="admin-card__head"><h2>Reiniciar</h2><span>Acciones destructivas</span></div>
          <p class="danger-copy">Las dos acciones piden escribir <strong>REINICIAR</strong>. La primera conserva la inscripción; la segunda archiva este intento y empieza de cero.</p>
          <div class="danger-actions">
            <button class="danger-action" type="button" data-action="reset-draft">
              <strong>Reiniciar draft</strong>
              <span>Mantiene participantes y secretos, borra todos los picks, desbloquea la lista y sortea un orden nuevo.</span>
            </button>
            <button class="danger-action" type="button" data-action="reset-tournament">
              <strong>Reiniciar torneo</strong>
              <span>Archiva esta liga y crea otra en inscripción, con enlace nuevo y sin participantes.</span>
            </button>
          </div>
        </section>
      ` : ""}
    </div>
  `;
}

function renderAdminInvite() {
  if (S.league.status !== "registration") {
    return `
      <div class="closed-note">
        ${icon("lock")}
        <span>La inscripción está cerrada. El enlace deja de funcionar al abrir el draft; los nombres y el orden quedan bloqueados.</span>
      </div>
    `;
  }
  if (!S.token) {
    return `
      <div class="closed-note">
        ${icon("key")}
        <span>No se pudo leer el token. Pulsa regenerar para crear uno nuevo o revisa los permisos del admin.</span>
        <button class="btn btn--small btn--ghost" type="button" data-action="regen-invite">${icon("refresh")} Regenerar</button>
      </div>
    `;
  }
  const url = inviteUrl();
  return `
    <div class="invite-box">
      <p class="form-hint">Comparte este enlace solo con quien vaya a jugar. Quien lo abra podrá apuntarse mientras la inscripción siga abierta.</p>
      <div class="invite-url">
        <code title="${escapeHTML(url)}">${escapeHTML(url)}</code>
        <button class="icon-btn" type="button" data-action="copy-invite" aria-label="Copiar enlace de invitación">${icon("copy")}</button>
      </div>
      <div class="invite-actions">
        <button class="btn btn--small btn--ghost" type="button" data-action="copy-invite">${icon("copy")} Copiar enlace</button>
        <button class="btn btn--small btn--ghost" type="button" data-action="regen-invite">${icon("refresh")} Regenerar</button>
      </div>
      <p class="invite-note">Si regeneras, el enlace anterior deja de funcionar de inmediato. Los participantes que ya están dentro no pierden su plaza. Caduca al abrir el draft.</p>
    </div>
  `;
}

function renderParticipantsTable() {
  if (!S.participants.length) {
    return `
      <div class="empty-state" style="border:1px dashed var(--line-strong);padding:34px 20px">
        <span class="empty-state__mark">${icon("users")}</span>
        <h3>Sin participantes</h3>
        <p>Comparte el enlace de invitación para que se apunte la gente. El draft necesita al menos 8.</p>
        ${S.league.status === "registration" ? `<button class="btn btn--ghost" type="button" data-action="copy-invite">${icon("copy")} Copiar enlace</button>` : ""}
      </div>
    `;
  }

  const locked = S.league.status !== "registration";
  return `
    <div class="participants-table-wrap">
      <table class="participants-table">
        <thead>
          <tr>
            <th>Participante</th>
            <th>Alta</th>
            <th>Picks</th>
            <th>Gasto</th>
            <th style="text-align:right">Acciones</th>
          </tr>
        </thead>
        <tbody>
          ${S.participants.map((participant) => {
            const team = getTeam(participant.id);
            return `
              <tr>
                <td>
                  <span class="table-person">
                    <span class="table-avatar" style="--team:${escapeHTML(participant.color)}">${escapeHTML(participantInitial(participant.name))}</span>
                    ${escapeHTML(participant.name)}${isOwnParticipant(participant.id) ? " · tú" : ""}
                  </span>
                </td>
                <td class="table-muted">${formatAgo(participant.createdAt)}</td>
                <td class="table-muted">${team.count} / ${settings().rounds}${participant.penaltyPicks ? ` · ${participant.penaltyPicks} pen.` : ""}</td>
                <td class="table-muted">${team.spent} pts</td>
                <td>
                  <div class="row-actions">
                    ${locked ? `
                      <span class="table-locked">${icon("lock")} Nombre</span>
                    ` : `
                      <button class="icon-btn" type="button" data-action="rename-participant" data-id="${escapeHTML(participant.id)}" aria-label="Renombrar a ${escapeHTML(participant.name)}">${icon("edit")}</button>
                      <button class="icon-btn" type="button" data-action="remove-participant" data-id="${escapeHTML(participant.id)}" aria-label="Eliminar a ${escapeHTML(participant.name)}">${icon("trash")}</button>
                    `}
                    <button class="icon-btn" type="button" data-action="regen-secret" data-id="${escapeHTML(participant.id)}" aria-label="Regenerar el secreto de ${escapeHTML(participant.name)}" title="Regenerar secreto">${icon("key")}</button>
                  </div>
                </td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderAdminPicks() {
  const picks = [...draftPicks()].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 12);
  if (!picks.length) return '<p class="rail-empty">Todavía no hay picks registrados.</p>';
  return `
    <div class="admin-picks">
      ${picks.map((pick) => {
        const entry = getLeagueEntry(pick.leagueEntryId);
        const participant = getParticipant(pick.participantId);
        return `
          <div class="admin-pick">
            <span class="admin-pick__sprite">${entry ? entrySprite(entry, { decorative: true }) : ""}</span>
            <span class="admin-pick__main">
              <span class="admin-pick__name">${escapeHTML(entry?.name || "—")}</span>
              <span class="admin-pick__meta">${escapeHTML(participant.name)} · ${pick.kind === "penalty" ? "repesca" : `pick ${pick.pickNumber}`} · ${formatAgo(pick.createdAt)}</span>
            </span>
            <span class="admin-pick__price">${pick.price} pts</span>
            <button class="text-btn text-btn--danger" type="button" data-action="remove-pick" data-id="${escapeHTML(pick.id)}">Quitar</button>
          </div>
        `;
      }).join("")}
    </div>
    ${draftPicks().length > 12 ? `<button class="btn btn--ghost btn--small" type="button" data-action="remove-pick">Ver todos los picks (${draftPicks().length})</button>` : ""}
  `;
}

function renderHistory() {
  if (!S.history.length) return '<p class="rail-empty">Todavía no hay movimientos.</p>';
  return `
    <ol class="history-list">
      ${S.history.map((item) => `
        <li class="history-item">
          <span class="history-item__dot"></span>
          <div>
            <p class="history-item__text">${escapeHTML(item.text)}</p>
            <p class="history-item__detail">${escapeHTML(item.detail || "")}</p>
          </div>
          <span class="history-item__time">${formatAgo(item.createdAt)}</span>
        </li>
      `).join("")}
    </ol>
  `;
}

/* --------------------------------------------------------------------------
   Filtros, pool y favoritos
   -------------------------------------------------------------------------- */

function updateFilterChrome() {
  const pickedIds = new Set(S.picks.map((pick) => pick.entryId));
  const availableCount = S.entries.filter((entry) => !pickedIds.has(entry.id)).length;
  const pickedCount = S.entries.length - availableCount;
  const countNode = $("#toolbar-count");
  if (countNode) countNode.textContent = `${availableCount} disponibles · ${pickedCount} elegidos`;

  const favCount = $("#fav-count");
  if (favCount) favCount.textContent = S.favorites.length;

  const filterCount = $("#filter-count");
  if (filterCount) filterCount.textContent = activeFilterCount();

  const clear = $("#clear-filters");
  if (clear) clear.hidden = !hasActiveFilters();

  const deck = $("#filter-deck");
  if (deck) deck.dataset.open = String(S.filterDeckOpen);

  const toggle = $("#filter-toggle");
  if (toggle) toggle.setAttribute("aria-expanded", String(S.filterDeckOpen));

  const favToggle = $('[data-action="toggle-favorites"]');
  if (favToggle) favToggle.setAttribute("aria-pressed", String(S.filters.favoritesOnly));

  $$('[data-action="availability"]').forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.value === S.filters.availability));
  });

  $$('[data-action="type"]').forEach((button) => {
    button.setAttribute("aria-pressed", String(S.filters.types.includes(button.dataset.type)));
  });

  const anyType = $('[data-action="type-any"]');
  if (anyType) anyType.setAttribute("aria-pressed", String(S.filters.types.length === 0));

  const poolCountLine = $("#pool-count-line");
  if (poolCountLine) {
    const filtered = getFilteredEntries();
    const { favorites, rest } = splitPool(filtered);
    const shown = S.filters.types.length >= 2
      ? Math.min(filtered.length, S.limit)
      : S.filters.favoritesOnly
        ? favorites.length
        : favorites.length + Math.min(rest.length, S.limit);
    poolCountLine.textContent = filtered.length ? `Mostrando ${shown} de ${filtered.length}` : "Sin resultados";
  }
}

function renderPoolAndCounts({ focusStarId = null, focusFavoriteId = null } = {}) {
  const pool = $("#pool");
  if (pool) pool.innerHTML = renderPool(S.view === "draft" && S.league?.status !== "registration" && Boolean(S.league));
  updateFilterChrome();
  if (focusStarId) {
    const star = document.getElementById(`star-${focusStarId}`);
    if (star) star.focus({ preventScroll: true });
  }
  if (focusFavoriteId) {
    const handle = $(`[data-fav-drag="${focusFavoriteId}"]`);
    if (handle) handle.focus({ preventScroll: true });
  }
}

function clearFilters({ focus = false } = {}) {
  S.filters = {
    query: "",
    availability: "available",
    mega: "all",
    price: "all",
    types: [],
    favoritesOnly: false,
    sort: "default",
  };
  S.limit = 60;
  render();
  if (focus) $("#search-input")?.focus();
}

function toggleFavorite(entryId) {
  const entry = getEntry(entryId);
  if (!entry) return;
  const index = S.favorites.indexOf(entryId);
  if (index >= 0) {
    S.favorites.splice(index, 1);
  } else {
    if (getEntryPick(entryId)) {
      showToast("Ese Pokémon ya está elegido. No se puede añadir a favoritos.");
      return;
    }
    S.favorites.unshift(entryId);
  }
  commitFavorites();
  renderPoolAndCounts({ focusStarId: entryId });
  if (S.modalKind === "detail") openEntryDetail(entryId, { keepScroll: true });
  if (S.favoriteWarning) {
    showToast("No se pudo guardar en este navegador. Los favoritos funcionarán solo durante esta sesión.");
    S.favoriteWarning = false;
  }
}

function clearFavorites() {
  if (!S.favorites.length) return;
  openConfirm({
    title: "Quitar todos los favoritos",
    body: `<p>Se quitarán <strong>${S.favorites.length}</strong> ${S.favorites.length === 1 ? "favorito" : "favoritos"} de este navegador. No afecta al draft ni a los equipos.</p>`,
    confirmLabel: "Quitar todos",
    danger: true,
    onConfirm: () => {
      S.favorites = [];
      commitFavorites();
      closeModal();
      renderPoolAndCounts();
      showToast("Favoritos vaciados.");
    },
  });
}

function clearFavoriteDropMarks() {
  $$(".entry.is-drop-before, .entry.is-drop-after").forEach((row) => {
    row.classList.remove("is-drop-before", "is-drop-after");
  });
}

function reorderFavorite(draggedId, targetId, after) {
  const from = S.favorites.indexOf(draggedId);
  if (from < 0) return false;
  const next = S.favorites.filter((id) => id !== draggedId);
  let target = next.indexOf(targetId);
  if (target < 0) return false;
  if (after) target += 1;
  next.splice(target, 0, draggedId);
  if (next.every((id, index) => id === S.favorites[index])) return false;
  S.favorites = next;
  if (S.favoriteSort !== "manual") {
    S.favoriteSort = "manual";
    commitFavoriteSort();
  }
  commitFavorites();
  return true;
}

function moveFavoriteBy(entryId, delta) {
  const from = S.favorites.indexOf(entryId);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= S.favorites.length) return;
  const next = [...S.favorites];
  next.splice(to, 0, next.splice(from, 1)[0]);
  S.favorites = next;
  S.favoriteSort = "manual";
  commitFavorites();
  commitFavoriteSort();
  renderPoolAndCounts({ focusFavoriteId: entryId });
  const entry = getEntry(entryId);
  showToast(`${entry ? entry.name : "Favorito"} movido a la posición ${to + 1} de ${S.favorites.length}.`);
}

function startFavoriteDrag(event) {
  const handle = event.target.closest("[data-fav-drag]");
  if (!handle || event.button !== 0) return;
  const row = handle.closest(".entry");
  if (!row) return;
  event.preventDefault();
  handle.focus({ preventScroll: true });
  favDrag = {
    id: handle.dataset.favDrag,
    pointerId: event.pointerId,
    row,
    targetId: null,
    after: false,
    moved: false,
    startX: event.clientX,
    startY: event.clientY,
  };
}

function updateFavoriteDrag(event) {
  if (!favDrag || event.pointerId !== favDrag.pointerId) return;
  if (!favDrag.moved) {
    if (Math.hypot(event.clientX - favDrag.startX, event.clientY - favDrag.startY) < 4) return;
    favDrag.moved = true;
    favDrag.row.classList.add("is-dragging");
    favDrag.row.style.zIndex = "3";
    document.body.classList.add("is-dragging-favorite");
  }
  event.preventDefault();
  clearFavoriteDropMarks();
  const element = document.elementFromPoint(event.clientX, event.clientY);
  const target = element?.closest?.(".entry.is-favorite") || null;
  if (!target || target === favDrag.row) {
    favDrag.targetId = null;
    return;
  }
  const rect = target.getBoundingClientRect();
  const after = event.clientY > rect.top + rect.height / 2;
  target.classList.add(after ? "is-drop-after" : "is-drop-before");
  favDrag.targetId = target.dataset.entryId;
  favDrag.after = after;
  const edge = 56;
  if (event.clientY < edge) window.scrollBy(0, -14);
  else if (event.clientY > window.innerHeight - edge) window.scrollBy(0, 14);
}

function endFavoriteDrag(commit) {
  if (!favDrag) return;
  const { row, id, targetId, after, moved } = favDrag;
  favDrag = null;
  row.style.zIndex = "";
  row.classList.remove("is-dragging");
  document.body.classList.remove("is-dragging-favorite");
  clearFavoriteDropMarks();
  if (!commit || !moved || !targetId) return;
  if (!reorderFavorite(id, targetId, after)) return;
  renderPoolAndCounts({ focusFavoriteId: id });
  const entry = getEntry(id);
  showToast(`${entry ? entry.name : "Favorito"} movido en tus favoritos.`);
}

/* --------------------------------------------------------------------------
   Picks
   -------------------------------------------------------------------------- */

function evaluatePick(entry, participantId) {
  const config = settings();
  const team = getTeam(participantId);
  const picksLeftAfter = config.rounds - team.count - 1;
  const spentAfter = team.spent + entry.price;
  if (picksLeftAfter < 0) {
    return {
      valid: false,
      reason: `El equipo ya tiene ${config.rounds} Pokémon. Quita uno antes de añadir otro.`,
      spentAfter,
      picksLeftAfter,
    };
  }
  if (config.budget === null || config.budget === undefined) {
    return {
      valid: true,
      reason: "Sin liga activa no hay presupuesto que comprobar.",
      spentAfter,
      picksLeftAfter,
    };
  }

  const available = S.entries.filter((candidate) => (
    candidate.id !== entry.id && !getEntryPick(candidate.id)
  ));
  const pricesAsc = available.map((candidate) => candidate.price).sort((a, b) => a - b);
  const pricesDesc = [...pricesAsc].reverse();
  const minFuture = pricesAsc.slice(0, picksLeftAfter).reduce((sum, price) => sum + price, 0);
  const maxFuture = pricesDesc.slice(0, picksLeftAfter).reduce((sum, price) => sum + price, 0);
  const minFinal = spentAfter + minFuture;
  const maxFinal = spentAfter + maxFuture;
  const hasMinimum = config.minSpend !== null && config.minSpend !== undefined;

  if (minFinal > config.budget) {
    return {
      valid: false,
      reason: `Con este pick, el equipo no podría bajar de ${minFinal} pts aunque el resto costara lo mínimo. El máximo es ${config.budget}.`,
      spentAfter,
      picksLeftAfter,
      minFinal,
      maxFinal,
    };
  }
  if (hasMinimum && maxFinal < config.minSpend) {
    return {
      valid: false,
      reason: `Con este pick, el equipo ya no podría llegar a ${config.minSpend} pts ni gastando el máximo en los picks que quedan.`,
      spentAfter,
      picksLeftAfter,
      minFinal,
      maxFinal,
    };
  }
  return {
    valid: true,
    reason: hasMinimum
      ? `Podrá cerrar entre ${config.minSpend} y ${config.budget} pts con ${plural(picksLeftAfter, "pick restante", "picks restantes")}.`
      : `Podrá cerrar con un máximo de ${config.budget} pts (sin mínimo) con ${plural(picksLeftAfter, "pick restante", "picks restantes")}.`,
    spentAfter,
    picksLeftAfter,
    minFinal,
    maxFinal,
  };
}

function pickRequestId(entryId, turn) {
  const key = `${S.league.id}:${entryId}:${turn.kind}:${turn.pickNumber}:${turn.participantId}`;
  const now = Date.now();
  if (S.lastPickRequest && S.lastPickRequest.key === key && now - S.lastPickRequest.at < 60000) {
    return S.lastPickRequest.id;
  }
  const id = randomUUID();
  S.lastPickRequest = { key, id, at: now };
  return id;
}

function openPickDialog(entryId) {
  const entry = getEntry(entryId);
  const turn = getCurrentTurn();
  if (!entry || !turn) return;
  if (!canPickNow()) {
    showToast(S.league?.paused ? "El draft está pausado." : "No es tu turno.");
    return;
  }
  const participant = getParticipant(turn.participantId);
  const evaluation = evaluatePick(entry, participant.id);
  const config = settings();
  const preview = `
    <div class="pick-preview">
      <span class="pick-preview__sprite">${entry.sprite ? `<img src="${escapeHTML(entry.sprite)}" alt="" width="56" height="56">` : ""}</span>
      <div>
        <h3>${escapeHTML(entry.name)}</h3>
        <div class="pick-preview__types">${entry.types.map((typeId) => typeTag(typeId)).join("")}</div>
        <p class="pick-preview__price"><strong>${entry.price}</strong> pts · ${entry.isMega ? "Mega" : "entrada normal"}${entry.spriteApproximate ? " · sprite aproximado" : ""}</p>
      </div>
    </div>
    <div class="pick-budget">
      <div class="pick-budget__line"><span>Equipo</span><strong>${escapeHTML(participant.name)}</strong></div>
      <div class="pick-budget__line"><span>Turno</span><strong>${turn.kind === "penalty" ? `Repesca · ronda ${turn.round}` : `${turn.pickNumber} de ${S.order.length} · ronda ${turn.round}`}</strong></div>
      <div class="pick-budget__line"><span>Gasto después del pick</span><strong>${evaluation.spentAfter} / ${config.budget} pts</strong></div>
      <div class="pick-budget__line"><span>Saldo después del pick</span><strong style="${config.budget - evaluation.spentAfter < 0 ? "color:var(--red-dark)" : ""}">${config.budget - evaluation.spentAfter} pts</strong></div>
      <div class="pick-budget__line"><span>Picks restantes</span><strong>${Math.max(evaluation.picksLeftAfter, 0)}</strong></div>
      <div class="pick-budget__verdict ${evaluation.valid ? "is-ok" : "is-bad"}">
        ${icon(evaluation.valid ? "check" : "info")} <span>${escapeHTML(evaluation.reason)}</span>
      </div>
      ${S.isAdmin ? `<p class="form-hint" style="margin-top:6px">Estás eligiendo como admin por ${escapeHTML(participant.name)}.</p>` : ""}
    </div>
  `;

  S.modalKind = "pick";
  openModal({
    title: "Confirmar pick",
    body: preview,
    actions: [
      { label: "Cancelar", variant: "ghost", action: "close" },
      {
        label: `Elegir para ${participant.name}`,
        variant: "primary",
        disabled: !evaluation.valid,
        onClick: () => submitPick(entry, turn),
      },
    ],
  });
}

async function submitPick(entry, turn) {
  if (!S.league || S.pickSubmitting) return;
  S.pickSubmitting = true;
  try {
    await submitPickOnce(entry, turn);
  } finally {
    S.pickSubmitting = false;
  }
}

async function submitPickOnce(entry, turn) {
  if (getEntryPick(entry.id)) {
    closeModal();
    showToast("Ese Pokémon acaba de ser elegido. Prueba con otro.");
    await refresh();
    return;
  }
  const evaluation = evaluatePick(entry, turn.participantId);
  if (!evaluation.valid) {
    showToast(evaluation.reason);
    return;
  }
  const requestId = pickRequestId(entry.id, turn);
  const args = {
    p_league_id: S.league.id,
    p_league_entry_id: entry.leagueEntryId,
    p_request_id: requestId,
  };
  if (!S.isAdmin && S.identity) args.p_secret = S.identity.secret;

  try {
    const { data, error } = await supabase.rpc("make_pick", args);
    if (error) throw error;
    closeModal();
    await refresh();
    const result = data || {};
    showToast(`${result.entry_name || entry.name} → ${result.participant_name || getParticipant(turn.participantId).name} · ${result.price || entry.price} pts`, S.isAdmin ? {
      actionLabel: "Deshacer",
      onAction: () => openUndoDialog(),
    } : {});
  } catch (error) {
    closeModal();
    const message = errorMessage(error);
    const stale = /No es tu turno|ya no está disponible|no está en curso|está pausado|está archivada/i.test(message);
    showToast(stale ? `La liga cambió. ${message}` : message);
    await refresh();
  }
}

function openUndoDialog() {
  if (S.picks.some((pick) => pick.kind === "edit")) {
    showToast("Hay equipos editados después del draft. Reinicia el draft para corregir picks.");
    return;
  }
  const picks = draftPicks();
  if (!picks.length) {
    showToast("No hay picks que deshacer.");
    return;
  }
  const last = [...picks].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
  const entry = getLeagueEntry(last.leagueEntryId);
  const participant = getParticipant(last.participantId);
  openConfirm({
    title: "Deshacer el último pick",
    body: `<p><strong>${escapeHTML(entry?.name || "—")}</strong> volverá a la lista y el turno retrocederá a ${escapeHTML(participant.name)}.</p><p class="form-hint">Se pausará el draft. Si ya había terminado, volverá a estar en curso. Esta corrección no penaliza al equipo.</p>`,
    confirmLabel: "Deshacer pick",
    danger: true,
    onConfirm: async () => {
      try {
        const { error } = await supabase.rpc("undo_last_pick", { p_league_id: S.league.id });
        if (error) throw error;
        closeModal();
        await refresh();
        showToast("Pick deshecho. El Pokémon vuelve a estar disponible y el draft queda pausado.");
      } catch (error) {
        closeModal();
        showToast(errorMessage(error));
        await refresh();
      }
    },
  });
}

function openRemovePickDialog(pickId = null) {
  if (!S.league || !["draft", "final"].includes(S.league.status)) {
    showToast("El draft no está en curso.");
    return;
  }
  if (S.picks.some((pick) => pick.kind === "edit")) {
    showToast("Hay equipos editados después del draft. Reinicia el draft para corregir picks.");
    return;
  }
  if (pickId) {
    const pick = S.picks.find((item) => item.id === pickId);
    if (!pick) return;
    const entry = getLeagueEntry(pick.leagueEntryId);
    const participant = getParticipant(pick.participantId);
    closeModal();
    openConfirm({
      title: "Quitar un pick concreto",
      body: `<p><strong>${escapeHTML(entry?.name || "—")}</strong> saldrá del equipo de ${escapeHTML(participant.name)} y volverá a la lista.</p><p>El equipo deberá reponerlo al final, en la fase de penalización, en orden serpiente. El resto del draft no cambia y el draft se pausará.</p><p class="form-hint">No es lo mismo que deshacer: aquí no se retrocede el turno.</p>`,
      confirmLabel: "Quitar pick",
      danger: true,
      onConfirm: async () => {
        try {
          const { error } = await supabase.rpc("remove_pick", {
            p_league_id: S.league.id,
            p_pick_id: pick.id,
          });
          if (error) throw error;
          closeModal();
          await refresh();
          showToast("Pick quitado. El equipo afectado repondrá al final.");
        } catch (error) {
          closeModal();
          showToast(errorMessage(error));
          await refresh();
        }
      },
    });
    return;
  }

  const picks = [...draftPicks()].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  S.modalKind = "remove-pick";
  openModal({
    title: "Quitar un pick",
    wide: true,
    body: picks.length ? `
      <p class="form-hint" style="margin-bottom:12px">Elige el pick que quieres retirar. El Pokémon vuelve a la lista y el equipo repone al final; no se retrocede el turno.</p>
      <div class="remove-pick-list">
        ${picks.map((pick) => {
          const entry = getLeagueEntry(pick.leagueEntryId);
          const participant = getParticipant(pick.participantId);
          return `
            <div class="admin-pick">
              <span class="admin-pick__sprite">${entry ? entrySprite(entry, { decorative: true }) : ""}</span>
              <span class="admin-pick__main">
                <span class="admin-pick__name">${escapeHTML(entry?.name || "—")}</span>
                <span class="admin-pick__meta">${escapeHTML(participant.name)} · ${pick.kind === "penalty" ? "repesca" : `pick ${pick.pickNumber}`} · ${formatAgo(pick.createdAt)}</span>
              </span>
              <span class="admin-pick__price">${pick.price} pts</span>
              <button class="btn btn--danger btn--small" type="button" data-action="remove-pick" data-id="${escapeHTML(pick.id)}">Quitar</button>
            </div>
          `;
        }).join("")}
      </div>
    ` : '<p class="rail-empty">No hay picks que quitar.</p>',
    actions: [{ label: "Cerrar", variant: "ghost", action: "close" }],
  });
}

/* --------------------------------------------------------------------------
   Acciones de admin
   -------------------------------------------------------------------------- */

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch (fallbackError) {
      return false;
    }
  }
}

function inviteUrl() {
  if (!S.token) return "";
  return `${window.location.origin}${window.location.pathname}?token=${encodeURIComponent(S.token)}`;
}

function recoveryLink(secret) {
  return `${window.location.origin}${window.location.pathname}#/recover?secret=${encodeURIComponent(secret)}`;
}

function readSettingsForm(form) {
  const nameInput = form.querySelector('[name="name"]');
  const budgetInput = form.querySelector('[name="budget"]');
  const minInput = form.querySelector('[name="minSpend"]');
  const maxInput = form.querySelector('[name="maxParticipants"]');
  const budgetText = budgetInput ? budgetInput.value.trim() : "";
  const minText = minInput ? minInput.value.trim() : "";
  const maxText = maxInput ? maxInput.value.trim() : "";
  return {
    name: nameInput ? nameInput.value.trim() : "",
    budget: /^\d+$/.test(budgetText) ? Number(budgetText) : null,
    minSpend: minText === "" ? null : (/^\d+$/.test(minText) ? Number(minText) : null),
    maxParticipants: /^\d+$/.test(maxText) ? Number(maxText) : null,
    budgetText,
    minText,
    maxText,
  };
}

function updateSettingsWarning(form, mode) {
  const warning = form.querySelector("[data-settings-warning]");
  if (!warning) return;
  const recommendedRaw = form.dataset.recommended ?? "";
  const recommended = recommendedRaw === "" ? null : Number(recommendedRaw);
  const values = readSettingsForm(form);
  const participants = S.league ? S.participants.length : 0;
  const messages = [];
  let blocking = false;

  if (recommended !== null && recommended < 8) {
    messages.push(`Con este presupuesto y esta lista solo caben ${recommended} equipos; necesitas al menos 8. Sube el presupuesto o ajusta el mínimo.`);
    blocking = true;
  } else if (recommended !== null && mode === "admin" && participants > recommended) {
    messages.push(`Con ${participants} participantes, esta combinación de presupuesto y lista solo da capacidad para ${recommended}. Sube el presupuesto o ajusta el mínimo/lista antes de guardar.`);
    blocking = true;
  }
  if (!blocking && recommended !== null && values.maxParticipants !== null && values.maxParticipants > recommended) {
    messages.push(mode === "create"
      ? `El máximo recomendado con esta lista y este presupuesto es ${recommended}. Puedes guardar ${values.maxParticipants}, pero la liga puede no cerrar con equipos completos.`
      : `El máximo recomendado con esta lista y este presupuesto es ${recommended}. Has escrito ${values.maxParticipants}; la liga puede no cerrar con equipos completos.`);
  }
  if (mode === "admin" && values.maxParticipants !== null && values.maxParticipants < participants) {
    messages.push(`El máximo no puede ser menor que los participantes actuales (${participants}).`);
    blocking = true;
  }

  warning.hidden = !messages.length;
  warning.textContent = messages.join(" ");
  warning.classList.toggle("is-blocking", blocking);
}

async function refreshSettingsPreview(form, { mode, leagueId = null }) {
  if (!form || (mode === "admin" && !S.league)) return;
  const recommendedNode = form.querySelector("[data-settings-recommended]");
  const values = readSettingsForm(form);
  const invalid = values.budget === null
    || values.budget <= 0
    || (values.minText !== "" && (values.minSpend === null || values.minSpend > values.budget));
  if (invalid) {
    delete form.dataset.recommended;
    if (recommendedNode) recommendedNode.textContent = "Recomendado: —";
    updateSettingsWarning(form, mode);
    return;
  }
  const sequence = (Number(form.dataset.previewSeq) || 0) + 1;
  form.dataset.previewSeq = String(sequence);
  const rounds = mode === "admin" ? S.league.rounds : settings().rounds;
  const recommended = await fetchRecommendedMax({
    budget: values.budget,
    minSpend: values.minSpend,
    rounds,
    leagueId,
  });
  if (form.dataset.previewSeq !== String(sequence)) return;
  if (recommended === null) {
    delete form.dataset.recommended;
    if (recommendedNode) recommendedNode.textContent = "Recomendado: —";
    updateSettingsWarning(form, mode);
    return;
  }
  form.dataset.recommended = String(recommended);
  if (recommendedNode) recommendedNode.textContent = `Recomendado: ${recommended}`;
  if (mode === "create") {
    const maxInput = form.querySelector('[name="maxParticipants"]');
    if (maxInput) {
      const previous = maxInput.dataset.recommended ?? "";
      const current = maxInput.value.trim();
      if (current === "" || (previous !== "" && current === previous)) {
        maxInput.value = String(recommended);
      }
      maxInput.dataset.recommended = String(recommended);
    }
  }
  updateSettingsWarning(form, mode);
}

function scheduleSettingsPreview(form, options) {
  if (!form) return;
  window.clearTimeout(form._settingsPreviewTimer);
  form._settingsPreviewTimer = window.setTimeout(() => {
    form._settingsPreviewTimer = 0;
    refreshSettingsPreview(form, options);
  }, 250);
}

function showSettingsError(form, message, fieldName = null) {
  const errorNode = form.querySelector("[data-settings-error]");
  if (errorNode) {
    errorNode.hidden = false;
    errorNode.textContent = message;
  }
  if (fieldName) form.querySelector(`[name="${fieldName}"]`)?.focus();
}

async function handleAdminSettingsSubmit(form) {
  if (!S.league || S.league.status !== "registration") {
    showToast("Los ajustes quedan bloqueados al abrir el draft.");
    return;
  }
  const errorNode = form.querySelector("[data-settings-error]");
  if (errorNode) errorNode.hidden = true;
  const values = readSettingsForm(form);
  const participants = S.participants.length;

  if (values.name.length < 1 || values.name.length > 100) {
    showSettingsError(form, "La liga necesita un nombre de 1 a 100 caracteres.", "name");
    return;
  }
  if (values.budget === null || values.budget <= 0) {
    showSettingsError(form, "El presupuesto debe ser un número entero mayor que 0.", "budget");
    return;
  }
  if (values.minText !== "" && values.minSpend === null) {
    showSettingsError(form, "El mínimo debe ser un número entero. Déjalo vacío para no tener mínimo.", "minSpend");
    return;
  }
  if (values.minSpend !== null && values.minSpend > values.budget) {
    showSettingsError(form, "El mínimo no puede superar el presupuesto.", "minSpend");
    return;
  }
  if (values.maxParticipants === null || values.maxParticipants < 8 || values.maxParticipants > 100) {
    showSettingsError(form, "El máximo de participantes debe estar entre 8 y 100.", "maxParticipants");
    return;
  }
  if (values.maxParticipants < participants) {
    showSettingsError(form, `El máximo no puede ser menor que los participantes actuales (${participants}). Elimina participantes antes de bajar el máximo.`, "maxParticipants");
    return;
  }

  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try {
    const recommended = await fetchRecommendedMax({
      budget: values.budget,
      minSpend: values.minSpend,
      rounds: S.league.rounds,
      leagueId: S.league.id,
    });
    if (recommended !== null && recommended < 8) {
      const message = `Con este presupuesto y esta lista solo caben ${recommended} equipos; necesitas al menos 8. Sube el presupuesto o ajusta el mínimo.`;
      form.dataset.recommended = String(recommended);
      showSettingsError(form, message);
      updateSettingsWarning(form, "admin");
      showToast(message);
      return;
    }
    if (recommended !== null && participants > recommended) {
      const message = `Con ${participants} participantes, este presupuesto y este mínimo solo dan capacidad para ${recommended}. Sube el presupuesto o ajusta el mínimo/lista antes de guardar.`;
      showSettingsError(form, message);
      updateSettingsWarning(form, "admin");
      showToast(message);
      return;
    }
    const { data, error } = await supabase.rpc("admin_update_league", {
      p_league_id: S.league.id,
      p_name: values.name,
      p_budget: values.budget,
      p_min_spend: values.minSpend === 0 ? null : values.minSpend,
      p_max_participants: values.maxParticipants,
    });
    if (error) throw error;
    const nextRecommended = Number(data?.recommended_max_participants);
    if (Number.isInteger(nextRecommended)) S.recommendedMaxParticipants = nextRecommended;
    await refresh();
    showToast("Liga actualizada.");
  } catch (error) {
    const message = errorMessage(error);
    if (errorNode) {
      errorNode.hidden = false;
      errorNode.textContent = message;
    }
    showToast(message);
  } finally {
    if (button) button.disabled = false;
  }
}

function openNewLeagueDialog() {
  S.modalKind = "new-league";
  openModal({
    title: "Crear liga",
    body: `
      <form class="settings-form" id="new-league-form" novalidate>
        <div class="field">
          <label class="field__label" for="league-name-input">Nombre de la liga</label>
          <input class="input" id="league-name-input" name="name" type="text" maxlength="100" placeholder="Liga de los Martes" autofocus>
        </div>
        <div class="field">
          <label class="field__label" for="league-season-input">Temporada <span style="font-weight:400">(opcional)</span></label>
          <input class="input" id="league-season-input" name="season" type="text" maxlength="100" placeholder="2026 · Temporada 1">
        </div>
        <div class="settings-grid">
          <label class="field">
            <span class="field__label">Presupuesto máximo</span>
            <input class="input" id="league-budget-input" name="budget" type="number" min="1" step="1" inputmode="numeric" value="100" required>
          </label>
          <label class="field">
            <span class="field__label">Mínimo <span style="font-weight:400">(opcional)</span></span>
            <input class="input" id="league-min-input" name="minSpend" type="number" min="0" step="1" inputmode="numeric" placeholder="Sin mínimo">
          </label>
          <label class="field">
            <span class="field__label">Máximo de participantes</span>
            <input class="input" id="league-max-input" name="maxParticipants" type="number" min="8" max="100" step="1" inputmode="numeric" placeholder="Calculando…" required>
          </label>
        </div>
        <p class="capacity-note" data-settings-recommended>Calculando recomendado…</p>
        <p class="capacity-warning" data-settings-warning hidden></p>
        <p class="form-hint">Se copiará la lista maestra actual (${masterCounts().entryCount} entradas); podrás ajustar sus precios durante la inscripción y se congelarán al abrir el draft.</p>
        <p class="form-error modal__error" id="league-error" hidden></p>
      </form>
    `,
    actions: [
      { label: "Cancelar", variant: "ghost", action: "close" },
      {
        label: "Crear liga",
        variant: "primary",
        onClick: async () => {
          const form = $("#new-league-form");
          if (!form) return;
          const name = form.querySelector('[name="name"]').value.trim();
          const season = form.querySelector('[name="season"]').value.trim();
          const errorNode = $("#league-error");
          const hideError = () => {
            if (errorNode) errorNode.hidden = true;
          };
          const showError = (message, fieldName) => {
            if (errorNode) {
              errorNode.hidden = false;
              errorNode.textContent = message;
            }
            if (fieldName) form.querySelector(`[name="${fieldName}"]`)?.focus();
          };
          hideError();
          if (name.length < 1 || name.length > 100) {
            showError("La liga necesita un nombre de 1 a 100 caracteres.", "name");
            return;
          }
          const values = readSettingsForm(form);
          if (values.budget === null || values.budget <= 0) {
            showError("El presupuesto debe ser un número entero mayor que 0.", "budget");
            return;
          }
          if (values.minText !== "" && values.minSpend === null) {
            showError("El mínimo debe ser un número entero. Déjalo vacío para no tener mínimo.", "minSpend");
            return;
          }
          if (values.minSpend !== null && values.minSpend > values.budget) {
            showError("El mínimo no puede superar el presupuesto.", "minSpend");
            return;
          }

          const recommended = await fetchRecommendedMax({
            budget: values.budget,
            minSpend: values.minSpend,
            rounds: settings().rounds,
            leagueId: null,
          });
          if (recommended !== null && recommended < 8) {
            const message = `Con este presupuesto y esta lista solo caben ${recommended} equipos; necesitas al menos 8. Sube el presupuesto o ajusta el mínimo.`;
            form.dataset.recommended = String(recommended);
            updateSettingsWarning(form, "create");
            showError(message);
            return;
          }
          if (values.maxParticipants === null || values.maxParticipants < 8 || values.maxParticipants > 100) {
            showError("El máximo de participantes debe estar entre 8 y 100.", "maxParticipants");
            return;
          }
          try {
            const { data, error } = await supabase.rpc("create_league", {
              p_name: name,
              p_season: season || null,
              p_budget: values.budget,
              p_min_spend: values.minSpend === 0 ? null : values.minSpend,
              p_max_participants: values.maxParticipants,
            });
            if (error) throw error;
            closeModal();
            await refresh();
            showToast("Liga creada. Comparte el enlace de invitación del panel.");
            if (data?.token) {
              openSecretDialog("Enlace de invitación", `${window.location.origin}${window.location.pathname}?token=${data.token}`, "Cópialo y compártelo con quienes vayan a jugar. Caduca al abrir el draft.");
            }
          } catch (error) {
            showError(errorMessage(error));
          }
        },
      },
    ],
  });
  const form = $("#new-league-form");
  if (form) {
    form.addEventListener("input", (event) => {
      const errorNode = $("#league-error");
      if (errorNode) errorNode.hidden = true;
      if (event.target.name === "budget" || event.target.name === "minSpend") {
        scheduleSettingsPreview(form, { mode: "create", leagueId: null });
      } else if (event.target.name === "maxParticipants") {
        updateSettingsWarning(form, "create");
      }
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      $("#modal-actions .btn:last-child")?.click();
    });
    refreshSettingsPreview(form, { mode: "create", leagueId: null });
  }
}

function openStartDraftDialog() {
  if (!S.league) return;
  if (S.participants.length < 8) {
    showToast("Necesitas al menos 8 participantes para abrir el draft.");
    return;
  }
  openConfirm({
    title: "Abrir el draft",
    body: `<p>Se cerrará la inscripción y se sorteará el orden de ${S.participants.length} participantes. Los nombres y el enlace de invitación quedarán bloqueados.</p><p class="form-hint">Cada equipo tendrá ${settings().rounds} turnos. Después podrás pausar, corregir y deshacer.</p>`,
    confirmLabel: "Abrir draft",
    onConfirm: async () => {
      try {
        const { error } = await supabase.rpc("start_draft", { p_league_id: S.league.id });
        if (error) throw error;
        closeModal();
        await refresh();
        showToast("Draft abierto. El orden ya está sorteado.");
      } catch (error) {
        closeModal();
        showToast(errorMessage(error));
        await refresh();
      }
    },
  });
}

function openArchiveDialog() {
  if (!S.league) return;
  const invalid = getTeams().filter((team) => !teamIsValid(team)).length;
  const body = invalid
    ? `<p>Hay <strong>${invalid} ${invalid === 1 ? "equipo" : "equipos"}</strong> incompletos o fuera del presupuesto. Se archivará igualmente en modo lectura. No se puede restaurar.</p>`
    : "<p>La liga quedará en modo lectura. Los equipos, picks e historial se conservan, pero no se puede restaurar.</p>";
  openConfirm({
    title: "Archivar la liga",
    body,
    confirmLabel: "Archivar liga",
    danger: true,
    requireWord: invalid ? "ARCHIVAR" : null,
    onConfirm: async () => {
      try {
        const archiveId = S.league.id;
        const { error } = await supabase.rpc("archive_league", {
          p_league_id: archiveId,
          p_force: invalid > 0,
        });
        if (error) throw error;
        closeModal();
        await refresh();
        window.location.hash = `#/archive/${archiveId}`;
        showToast("Liga archivada. Queda disponible en el archivo.");
      } catch (error) {
        closeModal();
        showToast(errorMessage(error));
        await refresh();
      }
    },
  });
}

function openResetDialog(kind) {
  if (!S.league) return;
  const draft = kind === "draft";
  openConfirm({
    title: draft ? "Reiniciar el draft" : "Reiniciar el torneo",
    body: draft
      ? "<p>Se borrarán todos los picks y la fase de penalización. Se conservan participantes, nombres y secretos; se sortea un orden nuevo y la lista queda libre. No se puede deshacer.</p>"
      : "<p>Esta liga se archivará y se creará otra en inscripción, sin participantes y con un enlace nuevo. La liga actual no se puede restaurar.</p>",
    confirmLabel: draft ? "Reiniciar draft" : "Reiniciar torneo",
    danger: true,
    requireWord: "REINICIAR",
    onConfirm: async () => {
      try {
        const rpc = draft ? "reset_draft" : "reset_tournament";
        const { error } = await supabase.rpc(rpc, {
          p_league_id: S.league.id,
          p_confirmation: "REINICIAR",
        });
        if (error) throw error;
        closeModal();
        await refresh();
        showToast(draft ? "Draft reiniciado. Orden nuevo sorteado." : "Torneo reiniciado. La liga nueva está en inscripción.");
      } catch (error) {
        closeModal();
        showToast(errorMessage(error));
        await refresh();
      }
    },
  });
}

function openCancelLeagueDialog() {
  if (!S.league || S.league.status !== "registration") return;
  openConfirm({
    title: "Cancelar la liga",
    body: `<p><strong>${escapeHTML(S.league.name)}</strong> se archivará y dejará de ser la liga activa. Se conservan participantes, picks e historial en <code>#/archive</code>; el enlace de invitación deja de funcionar. Podrás crear otra liga en inscripción.</p><p>No se puede restaurar desde la app.</p>`,
    confirmLabel: "Cancelar liga",
    danger: true,
    requireWord: "CANCELAR",
    onConfirm: async () => {
      try {
        const { error } = await supabase.rpc("admin_cancel_league", {
          p_league_id: S.league.id,
          p_confirmation: "CANCELAR",
        });
        if (error) throw error;
        closeModal();
        await refresh();
        showToast("Liga cancelada y archivada. Ya puedes crear otra.");
      } catch (error) {
        closeModal();
        showToast(errorMessage(error));
        await refresh();
      }
    },
  });
}

function openRenameParticipantDialog(participantId) {
  const participant = getParticipant(participantId);
  openPrompt({
    title: "Renombrar participante",
    label: `Nuevo nombre para ${participant.name}`,
    value: participant.name,
    onSubmit: async (value) => {
      const clean = cleanName(value);
      if (clean.length < 2 || clean.length > 100) return "El nombre debe tener entre 2 y 100 caracteres.";
      try {
        const { error } = await supabase.rpc("admin_rename_participant", {
          p_league_id: S.league.id,
          p_participant_id: participantId,
          p_name: clean,
        });
        if (error) throw error;
        closeModal();
        await refresh();
        showToast("Nombre actualizado.");
        return null;
      } catch (error) {
        return errorMessage(error);
      }
    },
  });
}

function openRemoveParticipantDialog(participantId) {
  const participant = getParticipant(participantId);
  openConfirm({
    title: "Eliminar participante",
    body: `<p><strong>${escapeHTML(participant.name)}</strong> perderá su plaza y su secreto. Si vuelve, tendrá que usar el enlace y elegir otro nombre.</p><p class="form-hint">Solo se puede hacer antes de abrir el draft.</p>`,
    confirmLabel: "Eliminar",
    danger: true,
    onConfirm: async () => {
      try {
        const { error } = await supabase.rpc("admin_remove_participant", {
          p_league_id: S.league.id,
          p_participant_id: participantId,
        });
        if (error) throw error;
        closeModal();
        await refresh();
        showToast("Participante eliminado.");
      } catch (error) {
        closeModal();
        showToast(errorMessage(error));
        await refresh();
      }
    },
  });
}

function openRegenerateSecretDialog(participantId) {
  const participant = getParticipant(participantId);
  openConfirm({
    title: "Regenerar secreto",
    body: `<p>Se generará un secreto nuevo para <strong>${escapeHTML(participant.name)}</strong>. El secreto anterior dejará de valer inmediatamente.</p><p class="form-hint">Úsalo solo si ha perdido el acceso en su navegador. Cópialo y dáselo por un canal privado.</p>`,
    confirmLabel: "Regenerar secreto",
    danger: true,
    onConfirm: async () => {
      try {
        const { data, error } = await supabase.rpc("regenerate_participant_secret", {
          p_league_id: S.league.id,
          p_participant_id: participantId,
        });
        if (error) throw error;
        if (S.identity?.participantId === participantId) {
          saveIdentity({ ...S.identity, secret: data.secret });
        }
        closeModal();
        await refresh();
        openSecretDialog(
          "Secreto nuevo",
          data.secret,
          `Dáselo a ${data.name}. El secreto anterior ya no funciona. También puedes enviarle el enlace de recuperación.`,
          { recoveryUrl: recoveryLink(data.secret) },
        );
      } catch (error) {
        closeModal();
        showToast(errorMessage(error));
      }
    },
  });
}

function openSecretDialog(title, value, note, options = {}) {
  const recovery = options.recoveryUrl ? `
    <p class="form-hint" style="margin-top:14px">Enlace de recuperación:</p>
    <div class="secret-box"><code>${escapeHTML(options.recoveryUrl)}</code></div>
    <div class="invite-actions">
      <button class="btn btn--small btn--ghost" type="button" data-action="copy-recovery" data-url="${escapeHTML(options.recoveryUrl)}">${icon("copy")} Copiar enlace</button>
    </div>
    <p class="form-hint">El enlace contiene el secreto: trátalo como privado y no lo publiques.</p>
  ` : "";
  S.modalKind = "secret";
  openModal({
    title,
    body: `
      <p class="form-hint">${escapeHTML(note)}</p>
      <div class="secret-box"><code>${escapeHTML(value)}</code></div>
      <div class="invite-actions">
        <button class="btn btn--small btn--ghost" type="button" data-action="copy-secret" data-secret="${escapeHTML(value)}">${icon("copy")} Copiar</button>
      </div>
      ${recovery}
    `,
    actions: [{ label: "Cerrar", variant: "ghost", action: "close" }],
  });
}

/* --------------------------------------------------------------------------
   Modales, toasts y entrada
   -------------------------------------------------------------------------- */

function openModal({ title, body, actions = [], onClose = null, wide = false }) {
  const modal = $("#modal");
  if (!modal) return;
  S.lastFocus = document.activeElement;
  S.modalOnClose = onClose;
  modal.classList.toggle("modal--wide", wide);
  $("#modal-title").textContent = title;
  $("#modal-body").innerHTML = body;
  const actionWrap = $("#modal-actions");
  actionWrap.innerHTML = "";
  actions.forEach((action) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `btn btn--${action.variant || "ghost"}`;
    button.textContent = action.label;
    if (action.disabled) button.disabled = true;
    if (action.action === "close") button.addEventListener("click", closeModal);
    else if (typeof action.onClick === "function") button.addEventListener("click", action.onClick);
    actionWrap.appendChild(button);
  });
  if (!actions.length) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn--ghost";
    button.textContent = "Cerrar";
    button.addEventListener("click", closeModal);
    actionWrap.appendChild(button);
  }
  if (!modal.open) modal.showModal();
  document.body.classList.add("is-locked");
  const autofocus = modal.querySelector("[autofocus]");
  if (autofocus) autofocus.focus();
}

function closeModal() {
  const modal = $("#modal");
  if (!modal || !modal.open) return;
  modal.close();
}

function openConfirm({ title, body, confirmLabel = "Confirmar", danger = false, requireWord = false, onConfirm }) {
  const extra = requireWord ? `
    <label class="field">
      <span class="field__label">Escribe <span class="confirm-word">${escapeHTML(requireWord)}</span> para confirmar</span>
      <input class="input" id="confirm-text" type="text" autocomplete="off" spellcheck="false">
    </label>
    <p class="form-error modal__error" id="confirm-error" hidden></p>
  ` : "";
  const confirmVariant = danger ? "danger" : "primary";
  openModal({
    title,
    body: `${body}${extra}`,
    actions: [
      { label: "Cancelar", variant: "ghost", action: "close" },
      {
        label: confirmLabel,
        variant: confirmVariant,
        disabled: Boolean(requireWord),
        onClick: () => {
          if (requireWord) {
            const input = $("#confirm-text");
            const value = input ? input.value.trim() : "";
            if (value !== requireWord) {
              const error = $("#confirm-error");
              if (error) {
                error.hidden = false;
                error.textContent = `Escribe ${requireWord} exactamente para continuar.`;
              }
              input?.focus();
              return;
            }
          }
          onConfirm();
        },
      },
    ],
  });
  if (requireWord) {
    const input = $("#confirm-text");
    const confirm = $("#modal-actions .btn:last-child");
    const error = $("#confirm-error");
    input?.addEventListener("input", () => {
      confirm.disabled = input.value !== requireWord;
      if (error) error.hidden = true;
    });
    input?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        confirm.click();
      }
    });
    window.setTimeout(() => input?.focus(), 40);
  }
}

function openPrompt({ title, label, value = "", confirmLabel = "Guardar", onSubmit }) {
  S.modalKind = "prompt";
  openModal({
    title,
    body: `
      <div class="field">
        <label class="field__label" for="prompt-value">${escapeHTML(label)}</label>
        <input class="input" id="prompt-value" type="text" value="${escapeHTML(value)}" maxlength="100" autocomplete="off" autofocus>
      </div>
      <p class="form-error modal__error" id="prompt-error" hidden></p>
    `,
    actions: [
      { label: "Cancelar", variant: "ghost", action: "close" },
      {
        label: confirmLabel,
        variant: "primary",
        onClick: async () => {
          const input = $("#prompt-value");
          const errorNode = $("#prompt-error");
          const error = await onSubmit(input.value);
          if (error) {
            if (errorNode) {
              errorNode.hidden = false;
              errorNode.textContent = error;
            }
            input.focus();
          }
        },
      },
    ],
  });
  const input = $("#prompt-value");
  input?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      $("#modal-actions .btn:last-child").click();
    }
  });
  window.setTimeout(() => {
    input?.focus();
    input?.select();
  }, 40);
}

function openEntryDetail(entryId, { keepScroll = false } = {}) {
  const entry = getEntry(entryId);
  if (!entry) return;
  const pick = getEntryPick(entry.id);
  const buyer = pick ? getParticipant(pick.participantId) : null;
  const isFavorite = S.favorites.includes(entry.id);
  const canFavorite = !pick || isFavorite;
  const canPick = canPickNow() && !pick;
  const styles = entry.styleSets.length ? `
    <div class="detail__fact" style="grid-column:1/-1">
      <dt>Estilos</dt>
      <dd>
        <div class="style-list">
          ${entry.styleSets.map((style) => `
            <div class="style-row">
              <span>${escapeHTML(style.label)}</span>
              <span class="style-row__types">${style.types.map((typeId) => typeTag(typeId)).join("")}</span>
            </div>
          `).join("")}
        </div>
      </dd>
    </div>
  ` : "";
  const detail = `
    <div class="detail">
      <div class="detail__top">
        <div class="detail__sprite">${entry.sprite ? `<img src="${escapeHTML(entry.sprite)}" alt="" width="86" height="86">` : entrySprite(entry, { className: "detail__fallback" })}</div>
        <div>
          <h2>${escapeHTML(entry.name)}</h2>
          <div class="detail__badges">
            ${entry.isMega ? '<span class="badge badge--mega">Mega</span>' : ""}
            ${entry.styleSets.length ? '<span class="badge badge--soft">4 estilos</span>' : ""}
            ${entry.spriteApproximate ? '<span class="badge badge--warn">Sprite aproximado</span>' : ""}
            ${pick ? `<span class="badge badge--picked">Elegido por ${escapeHTML(buyer?.name || "—")}</span>` : '<span class="badge badge--ok">Disponible</span>'}
          </div>
          <div class="detail__types">${entry.types.map((typeId) => typeTag(typeId)).join("")}</div>
        </div>
      </div>
      <dl class="detail__facts">
        <div class="detail__fact"><dt>Precio</dt><dd><strong>${entry.price}</strong> pts</dd></div>
        <div class="detail__fact"><dt>Orden</dt><dd>#${entry.order}</dd></div>
        <div class="detail__fact"><dt>Especie base</dt><dd>${escapeHTML(entry.baseSpecies)}</dd></div>
        <div class="detail__fact"><dt>Búsqueda</dt><dd>${escapeHTML(entry.aliases.slice(0, 5).join(", ") || "—")}</dd></div>
        ${styles}
      </dl>
      ${entry.spriteApproximate ? '<p class="form-hint">Esta Mega custom no tiene sprite oficial; se usa el más cercano.</p>' : ""}
      <div class="detail__actions">
        ${canPick ? `<button class="btn btn--primary btn--small" type="button" data-action="pick" data-id="${escapeHTML(entry.id)}">${icon("plus")} Elegir</button>` : ""}
        <button class="btn btn--ghost btn--small" type="button" data-action="fav" data-id="${escapeHTML(entry.id)}" aria-pressed="${isFavorite}"${canFavorite ? "" : " disabled"}>
          ${icon("star")} ${isFavorite ? "Quitar de favoritos" : "Añadir a favoritos"}
        </button>
      </div>
    </div>
  `;
  S.modalKind = "detail";
  openModal({ title: "Ficha", body: detail, actions: [], wide: false });
  if (keepScroll) window.setTimeout(() => $("#modal-body")?.scrollTo?.(0, 0), 0);
}

function openTeamDetail(participantId) {
  const team = getTeam(participantId);
  const config = settings();
  const complete = team.count === config.rounds;
  const budgetOk = budgetIsOk(team.spent, config);
  const budgetNote = budgetOk
    ? ""
    : config.minSpend === null || config.minSpend === undefined
      ? `Gasto por encima del máximo de ${config.budget} pts. `
      : `Gasto fuera del rango ${budgetRangeLabel(config)}. `;
  S.modalKind = "team";
  openModal({
    title: `Equipo de ${team.participant.name}`,
    wide: true,
    body: `
      <div class="team-detail">
        <div class="team-detail__summary">
          <span>${team.count} de ${config.rounds} Pokémon</span>
          <span>${team.spent}${config.budget === null ? "" : ` / ${config.budget}`} pts gastados${team.remaining === null ? "" : ` · ${team.remaining} de saldo`}</span>
          <span class="badge ${complete && budgetOk ? "badge--ok" : "badge--warn"}">${complete && budgetOk ? "Válido" : "Revisar"}</span>
        </div>
        <ol class="roster">
          ${team.picks.map((pick) => `
            <li class="roster__row">
              <span class="roster__sprite">${pick.entry.sprite ? `<img src="${escapeHTML(pick.entry.sprite)}" alt="" width="27" height="27">` : entrySprite(pick.entry, { decorative: true })}</span>
              <span class="roster__main">
                <span class="roster__name">${escapeHTML(pick.entry.name)}</span>
                <span class="roster__types">${typeDots(pick.entry)}</span>
              </span>
              <span class="roster__price">${pick.price} pts</span>
            </li>
          `).join("") || '<li class="rail-empty">Sin picks todavía.</li>'}
        </ol>
        <p class="form-hint">${complete ? "" : `Faltan ${config.rounds - team.count} Pokémon. `}${budgetNote}Los avisos no bloquean la edición del admin.</p>
      </div>
    `,
    actions: [
      ...(S.isAdmin && S.league.status === "final" ? [{
        label: "Editar equipo",
        variant: "primary",
        onClick: () => { closeModal(); openTeamEditor(participantId); },
      }] : []),
      { label: "Cerrar", variant: "ghost", action: "close" },
    ],
  });
}

function openTeamEditor(participantId) {
  if (!S.isAdmin || S.league?.status !== "final") return;
  const team = getTeam(participantId);
  S.editor = {
    participantId,
    query: "",
    selected: new Set(team.picks.map((pick) => pick.leagueEntryId).filter(Boolean)),
  };
  S.modalKind = "editor";
  openModal({
    title: `Editar equipo de ${team.participant.name}`,
    wide: true,
    body: '<div id="team-editor"></div>',
    actions: [
      { label: "Cancelar", variant: "ghost", action: "close" },
      {
        label: "Guardar equipo",
        variant: "primary",
        onClick: saveTeamEditor,
      },
    ],
  });
  renderTeamEditor();
}

function renderTeamEditor() {
  const root = $("#team-editor");
  if (!root || !S.editor) return;
  const config = settings();
  const selected = [...S.editor.selected]
    .map((leagueEntryId) => getLeagueEntry(leagueEntryId))
    .filter(Boolean)
    .sort((a, b) => a.order - b.order);
  const total = selected.reduce((sum, entry) => sum + entry.price, 0);
  const warnings = [];
  if (selected.length !== config.rounds) warnings.push(`El equipo tiene ${selected.length} de ${config.rounds} Pokémon.`);
  if (!budgetIsOk(total, config)) {
    warnings.push(config.minSpend === null || config.minSpend === undefined
      ? `El gasto es ${total} pts; el máximo es ${config.budget} (sin mínimo).`
      : `El gasto es ${total} pts; debe quedar entre ${config.minSpend} y ${config.budget}.`);
  }

  root.innerHTML = `
    <div class="editor-summary">
      <span><strong>${selected.length}</strong> / ${config.rounds} Pokémon</span>
      <span><strong>${total}</strong> pts</span>
      <span class="badge ${warnings.length ? "badge--warn" : "badge--ok"}">${warnings.length ? "Con avisos" : "Válido"}</span>
    </div>
    ${warnings.length ? `<div class="editor-warnings">${warnings.map((warning) => `<p>${icon("alert")} ${escapeHTML(warning)}</p>`).join("")}</div>` : ""}
    <div class="editor-columns">
      <section class="editor-panel">
        <h3>Equipo</h3>
        <ol class="editor-selected">
          ${selected.length ? selected.map((entry) => `
            <li class="editor-row">
              <span class="editor-row__main"><strong>${escapeHTML(entry.name)}</strong><span>${entry.price} pts · ${escapeHTML(typeNames(entry))}</span></span>
              <button class="icon-btn" type="button" data-action="editor-toggle" data-id="${escapeHTML(entry.leagueEntryId)}" aria-label="Quitar ${escapeHTML(entry.name)}">${icon("close")}</button>
            </li>
          `).join("") : '<li class="rail-empty">Sin Pokémon. Busca a la derecha para añadir.</li>'}
        </ol>
      </section>
      <section class="editor-panel">
        <h3>Añadir</h3>
        <label class="search" style="margin-bottom:10px">
          <span class="sr-only">Buscar Pokémon para el equipo</span>
          ${icon("search", "search__icon")}
          <input id="editor-search" type="search" placeholder="Buscar por nombre o tipo…" value="${escapeHTML(S.editor.query)}" autocomplete="off">
        </label>
        <div id="editor-results" class="editor-results"></div>
      </section>
    </div>
  `;
  renderTeamEditorResults();
  $("#editor-search")?.addEventListener("input", (event) => {
    S.editor.query = event.target.value;
    renderTeamEditorResults();
  });
}

function renderTeamEditorResults() {
  const root = $("#editor-results");
  if (!root || !S.editor) return;
  const query = normalizeSearch(S.editor.query);
  const team = getTeam(S.editor.participantId);
  const selected = S.editor.selected;
  const otherPicks = new Map(
    S.picks
      .filter((pick) => pick.participantId !== S.editor.participantId)
      .map((pick) => [pick.leagueEntryId, pick]),
  );
  const results = S.entries
    .filter((entry) => !query || entry.haystack.includes(query))
    .filter((entry) => !otherPicks.has(entry.leagueEntryId))
    .slice(0, 80);

  root.innerHTML = results.length ? results.map((entry) => {
    const isSelected = selected.has(entry.leagueEntryId);
    const isOther = Boolean(otherPicks.get(entry.leagueEntryId));
    const atLimit = !isSelected && selected.size >= settings().rounds;
    return `
      <div class="editor-result${isSelected ? " is-selected" : ""}">
        <span class="editor-result__main">
          <strong>${escapeHTML(entry.name)}</strong>
          <span>${entry.price} pts · ${escapeHTML(typeNames(entry))}${isOther ? " · ya elegido" : ""}</span>
        </span>
        <button class="icon-btn" type="button" data-action="editor-toggle" data-id="${escapeHTML(entry.leagueEntryId)}" aria-label="${isSelected ? "Quitar" : "Añadir"} ${escapeHTML(entry.name)}"${isOther || atLimit ? " disabled" : ""}>
          ${icon(isSelected ? "close" : "plus")}
        </button>
      </div>
    `;
  }).join("") : '<p class="rail-empty">Sin resultados.</p>';
}

async function saveTeamEditor() {
  if (!S.editor) return;
  try {
    const { data, error } = await supabase.rpc("edit_team", {
      p_league_id: S.league.id,
      p_participant_id: S.editor.participantId,
      p_league_entry_ids: [...S.editor.selected],
    });
    if (error) throw error;
    const warnings = Array.isArray(data?.warnings) ? data.warnings : [];
    closeModal();
    await refresh();
    showToast(warnings.length ? `Equipo guardado con ${warnings.length} aviso(s).` : "Equipo guardado.");
  } catch (error) {
    showToast(errorMessage(error));
  }
}

function showToast(message, { actionLabel = null, onAction = null, duration = 6500 } = {}) {
  const region = $("#toasts");
  if (!region) return;
  const toast = document.createElement("div");
  toast.className = "toast";
  const text = document.createElement("p");
  text.className = "toast__text";
  text.textContent = message;
  toast.appendChild(text);
  if (actionLabel && typeof onAction === "function") {
    const action = document.createElement("button");
    action.type = "button";
    action.className = "toast__action";
    action.textContent = actionLabel;
    action.addEventListener("click", () => {
      removeToast(toast);
      onAction();
    });
    toast.appendChild(action);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.className = "toast__close";
  close.setAttribute("aria-label", "Cerrar aviso");
  close.innerHTML = icon("close");
  close.addEventListener("click", () => removeToast(toast));
  toast.appendChild(close);
  region.appendChild(toast);
  window.setTimeout(() => removeToast(toast), duration);
}

function removeToast(toast) {
  if (!toast || !toast.isConnected) return;
  toast.classList.add("is-leaving");
  window.setTimeout(() => toast.remove(), 180);
}

function errorMessage(error) {
  const message = error?.message || error?.error_description || String(error || "Error desconocido.");
  if (/Invalid login credentials/i.test(message)) return "Usuario/email o contraseña incorrectos.";
  if (/duplicate key/i.test(message) && /picks/i.test(message)) return "Ese pick ya se estaba registrando. Se recargó la liga.";
  if (/JWT|token/i.test(message) && !/secreto/i.test(message)) return "La sesión del admin caducó. Vuelve a entrar.";
  return message;
}

/* --------------------------------------------------------------------------
   Acciones de interfaz
   -------------------------------------------------------------------------- */

async function handleAction(action, element, event) {
  if (!action) return;
  const id = element?.dataset?.id || null;

  if (action === "list-tab") {
    S.adminTab = element.dataset.tab === "master" ? "master" : "league";
    S.listForm = null;
    S.listQuery = "";
    S.listFilter = "all";
    render();
  } else if (action === "list-filter") {
    S.listFilter = element.dataset.filter || "all";
    syncListFormValues();
    render();
  } else if (action === "list-select") {
    const source = element.dataset.source === "master" ? "master" : "league";
    openListForm({ mode: "edit", source, entryId: id });
  } else if (action === "list-new") {
    openListForm({ mode: "new", source: currentAdminTab() });
  } else if (action === "list-close-form") {
    closeListForm();
  } else if (action === "list-toggle-type") {
    await toggleListType(element.dataset.type);
  } else if (action === "list-save") {
    await saveListForm();
  } else if (action === "list-retire") {
    openRetireEntryDialog(id);
  } else if (action === "list-restore") {
    openRestoreEntryDialog(id);
  } else if (action === "list-remove-league") {
    openRemoveLeagueEntryDialog(id);
  } else if (action === "list-open-picker") {
    openListPicker();
  } else if (action === "list-picker-add") {
    await addEntryToLeague(id);
  } else if (action === "list-export") {
    exportMasterList();
  } else if (action === "detail") {
    event?.preventDefault();
    openEntryDetail(id);
  } else if (action === "pick") {
    event?.preventDefault();
    openPickDialog(id);
  } else if (action === "fav") {
    event?.preventDefault();
    toggleFavorite(id);
  } else if (action === "availability") {
    S.filters.availability = element.dataset.value;
    S.limit = 60;
    renderPoolAndCounts();
  } else if (action === "type") {
    const typeId = element.dataset.type;
    const index = S.filters.types.indexOf(typeId);
    if (index >= 0) S.filters.types.splice(index, 1);
    else S.filters.types.push(typeId);
    S.limit = 60;
    renderPoolAndCounts();
  } else if (action === "type-any") {
    S.filters.types = [];
    S.limit = 60;
    renderPoolAndCounts();
  } else if (action === "toggle-favorites") {
    S.filters.favoritesOnly = !S.filters.favoritesOnly;
    S.limit = 60;
    renderPoolAndCounts();
  } else if (action === "load-more") {
    S.limit += 60;
    renderPoolAndCounts();
  } else if (action === "clear-filters") {
    clearFilters({ focus: true });
  } else if (action === "toggle-filters") {
    S.filterDeckOpen = !S.filterDeckOpen;
    const deck = $("#filter-deck");
    const toggle = $("#filter-toggle");
    if (deck) deck.dataset.open = String(S.filterDeckOpen);
    if (toggle) toggle.setAttribute("aria-expanded", String(S.filterDeckOpen));
  } else if (action === "clear-favorites") {
    clearFavorites();
  } else if (action === "copy-invite") {
    const ok = await copyText(inviteUrl());
    showToast(ok ? "Enlace copiado." : "No se pudo copiar el enlace. Selecciónalo a mano.");
  } else if (action === "copy-secret") {
    const ok = await copyText(element.dataset.secret || "");
    showToast(ok ? "Secreto copiado." : "No se pudo copiar. Selecciónalo a mano.");
  } else if (action === "copy-recovery") {
    const ok = await copyText(element.dataset.url || "");
    showToast(ok ? "Enlace de recuperación copiado." : "No se pudo copiar. Selecciónalo a mano.");
  } else if (action === "regen-invite") {
    openConfirm({
      title: "Regenerar enlace",
      body: "<p>El enlace anterior dejará de funcionar de inmediato. Los participantes que ya están dentro conservan su plaza.</p>",
      confirmLabel: "Regenerar enlace",
      danger: true,
      onConfirm: async () => {
        try {
          const { data, error } = await supabase.rpc("regenerate_invite_token", { p_league_id: S.league.id });
          if (error) throw error;
          closeModal();
          await refresh();
          if (data?.token) {
            const url = `${window.location.origin}${window.location.pathname}?token=${data.token}`;
            openSecretDialog("Enlace nuevo", url, "El enlace anterior ya no vale. Comparte este.");
          } else {
            showToast("Enlace regenerado.");
          }
        } catch (error) {
          closeModal();
          showToast(errorMessage(error));
        }
      },
    });
  } else if (action === "start-draft") {
    openStartDraftDialog();
  } else if (action === "toggle-pause") {
    if (!S.league) return;
    try {
      const { error } = await supabase.rpc("set_pause", {
        p_league_id: S.league.id,
        p_paused: !S.league.paused,
      });
      if (error) throw error;
      await refresh();
      showToast(S.league?.paused ? "Draft pausado." : "Draft reanudado.");
    } catch (error) {
      showToast(errorMessage(error));
    }
  } else if (action === "undo") {
    openUndoDialog();
  } else if (action === "remove-pick") {
    openRemovePickDialog(id);
  } else if (action === "archive") {
    openArchiveDialog();
  } else if (action === "new-league") {
    openNewLeagueDialog();
  } else if (action === "reset-draft") {
    openResetDialog("draft");
  } else if (action === "reset-tournament") {
    openResetDialog("tournament");
  } else if (action === "cancel-league") {
    openCancelLeagueDialog();
  } else if (action === "rename-participant") {
    openRenameParticipantDialog(id);
  } else if (action === "remove-participant") {
    openRemoveParticipantDialog(id);
  } else if (action === "regen-secret") {
    openRegenerateSecretDialog(id);
  } else if (action === "self-rename") {
    openSelfRenameDialog();
  } else if (action === "focus-pool") {
    if (S.view !== "draft") {
      navigate("draft");
      window.setTimeout(() => {
        $("#search-input")?.scrollIntoView({ behavior: "smooth", block: "center" });
        $("#search-input")?.focus({ preventScroll: true });
      }, 80);
    } else {
      $("#search-input")?.scrollIntoView({ behavior: "smooth", block: "center" });
      $("#search-input")?.focus({ preventScroll: true });
    }
  } else if (action === "view-team") {
    openTeamDetail(id);
  } else if (action === "edit-team") {
    openTeamEditor(id);
  } else if (action === "editor-toggle") {
    if (!S.editor) return;
    const leagueEntryId = element.dataset.id;
    if (S.editor.selected.has(leagueEntryId)) {
      S.editor.selected.delete(leagueEntryId);
    } else {
      if (S.editor.selected.size >= settings().rounds) {
        showToast(`Un equipo no puede tener más de ${settings().rounds} entradas.`);
        return;
      }
      S.editor.selected.add(leagueEntryId);
    }
    renderTeamEditor();
  } else if (action === "logout") {
    await supabase.auth.signOut();
    await refreshAuth();
    S.isAdmin = false;
    S.recommendedMaxParticipants = null;
    try {
      await loadMasterEntries();
    } catch (error) {
      /* se conserva la última copia cargada */
    }
    if (S.view === "admin") navigate("draft");
    else render();
    showToast("Sesión cerrada.");
  } else if (action === "retry") {
    if (!supabase && CONFIGURED) {
      window.location.reload();
      return;
    }
    renderLoading();
    await refresh();
  }
}

function openSelfRenameDialog() {
  if (!S.identity || !S.league) return;
  if (S.league.status !== "registration") {
    showToast("El nombre ya está bloqueado desde que empezó el draft.");
    return;
  }
  const participant = S.participants.find((item) => item.id === S.identity.participantId);
  if (!participant) {
    showToast("Tu plaza ya no existe en esta liga.");
    return;
  }
  openPrompt({
    title: "Cambiar tu nombre",
    label: "Nombre visible",
    value: participant.name,
    onSubmit: async (value) => {
      const clean = cleanName(value);
      if (clean.length < 2 || clean.length > 100) return "El nombre debe tener entre 2 y 100 caracteres.";
      try {
        const { error } = await supabase.rpc("rename_participant", {
          p_league_id: S.league.id,
          p_participant_id: S.identity.participantId,
          p_secret: S.identity.secret,
          p_name: clean,
        });
        if (error) throw error;
        saveIdentity({ ...S.identity, name: clean });
        closeModal();
        await refresh();
        showToast("Nombre actualizado.");
        return null;
      } catch (error) {
        return errorMessage(error);
      }
    },
  });
}

async function handleRecover(form) {
  const input = form.querySelector("#recover-secret");
  const errorNode = form.querySelector("[data-recover-error]");
  const button = form.querySelector("button[type=submit]");
  const secret = input.value.trim();

  if (!secret) {
    if (errorNode) {
      errorNode.hidden = false;
      errorNode.textContent = "Pega el secreto que te dio el admin.";
    }
    input.focus();
    return;
  }
  if (errorNode) errorNode.hidden = true;
  if (button) button.disabled = true;
  try {
    const { data, error } = await supabase.rpc("restore_participant", { p_secret: secret });
    if (error) throw error;
    saveIdentity({
      leagueId: data.league_id,
      participantId: data.participant_id,
      name: data.name,
      secret,
    });
    storageRemove(STORAGE.invite);
    S.inviteToken = null;
    S.recoverSecret = "";
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#/recover`);
    showToast(`Acceso restaurado como ${data.name}.`);
    window.location.hash = "#/draft";
  } catch (error) {
    if (errorNode) {
      errorNode.hidden = false;
      errorNode.textContent = errorMessage(error);
    }
    input.focus();
  } finally {
    if (button) button.disabled = false;
  }
}

async function handleJoin(form) {
  if (!S.inviteToken) {
    showToast("La inscripción es por invitación.");
    return;
  }
  const input = form.querySelector("#join-name");
  const errorNode = form.querySelector("[data-join-error]");
  const clean = cleanName(input.value);
  if (clean.length < 2 || clean.length > 100) {
    if (errorNode) {
      errorNode.hidden = false;
      errorNode.textContent = "El nombre debe tener entre 2 y 100 caracteres.";
    }
    input.focus();
    return;
  }
  if (errorNode) errorNode.hidden = true;
  const button = form.querySelector("button[type=submit]");
  if (button) button.disabled = true;
  try {
    const { data, error } = await supabase.rpc("join_draft", {
      p_token: S.inviteToken,
      p_name: clean,
    });
    if (error) throw error;
    saveIdentity({
      leagueId: data.league_id,
      participantId: data.participant_id,
      name: data.name,
      secret: data.secret,
    });
    storageRemove(STORAGE.invite);
    S.inviteToken = null;
    await refresh();
    showToast(`Ya estás dentro, ${data.name}.`);
  } catch (error) {
    if (errorNode) {
      errorNode.hidden = false;
      errorNode.textContent = errorMessage(error);
    }
    input.focus();
  } finally {
    if (button) button.disabled = false;
  }
}

async function handleLogin(form) {
  const identifier = form.querySelector("#login-user").value.trim();
  const password = form.querySelector("#login-password").value;
  const errorNode = form.querySelector("[data-login-error]");
  const button = form.querySelector("button[type=submit]");
  if (!identifier || !password) {
    if (errorNode) {
      errorNode.hidden = false;
      errorNode.textContent = "Rellena usuario/email y contraseña.";
    }
    return;
  }
  const email = identifier.includes("@")
    ? identifier
    : String(CONFIG.adminEmail || "").trim();
  if (!email) {
    if (errorNode) {
      errorNode.hidden = false;
      errorNode.textContent = "Escribe el email del admin o configura adminEmail en config.js.";
    }
    return;
  }
  if (button) button.disabled = true;
  try {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    await refreshAuth();
    if (!S.isAdmin) {
      throw new Error("Esta cuenta no está autorizada como admin. Añádela a la tabla admins.");
    }
    await refresh();
    showToast("Sesión de admin iniciada.");
  } catch (error) {
    if (errorNode) {
      errorNode.hidden = false;
      errorNode.textContent = errorMessage(error);
    }
  } finally {
    if (button) button.disabled = false;
  }
}

/* --------------------------------------------------------------------------
   Tiempo real
   -------------------------------------------------------------------------- */

async function syncRealtime() {
  const route = parseRoute();
  if (route.view === "archive" || !S.league || S.league.status === "archived") {
    if (channel) {
      await supabase.removeChannel(channel);
      channel = null;
      channelLeagueId = null;
    }
    return;
  }
  if (channel && channelLeagueId === S.league.id) return;
  if (channel) {
    await supabase.removeChannel(channel);
    channel = null;
  }
  channelLeagueId = S.league.id;
  channel = supabase.channel(`league:${S.league.id}`);
  const tables = ["leagues", "participants", "picks", "history", "league_order", "penalty_queue"];
  for (const table of tables) {
    channel.on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table,
        filter: table === "leagues" ? `id=eq.${S.league.id}` : `league_id=eq.${S.league.id}`,
      },
      () => scheduleRefresh(),
    );
  }
  channel.subscribe((status) => {
    if (status === "SUBSCRIBED") {
      S.online = true;
      updateBanner();
    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      S.online = false;
      updateBanner();
    }
  });
}

function scheduleRefresh() {
  window.clearTimeout(realtimeTimer);
  realtimeTimer = window.setTimeout(() => {
    syncListFormValues();
    refresh();
  }, 160);
}

/* --------------------------------------------------------------------------
   Eventos y arranque
   -------------------------------------------------------------------------- */

function bindEvents() {
  const main = $("#main");
  main?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    handleAction(button.dataset.action, button, event);
  });

  $("#modal")?.addEventListener("click", (event) => {
    const closeTrigger = event.target.closest("[data-modal-close]");
    if (closeTrigger && $("#modal").contains(closeTrigger)) {
      closeModal();
      return;
    }
    const actionButton = event.target.closest("[data-action]");
    if (actionButton) handleAction(actionButton.dataset.action, actionButton, event);
    if (event.target === $("#modal")) closeModal();
  });

  $("#modal")?.addEventListener("input", (event) => {
    if (event.target.id === "list-picker-search") {
      S.pickerQuery = event.target.value;
      refreshListPickerBody();
    }
  });

  $("#modal")?.addEventListener("close", () => {
    document.body.classList.remove("is-locked");
    const callback = S.modalOnClose;
    S.modalOnClose = null;
    S.modalKind = null;
    if (typeof callback === "function") callback();
    if (S.lastFocus && typeof S.lastFocus.focus === "function") {
      S.lastFocus.focus({ preventScroll: true });
    }
    S.lastFocus = null;
  });

  main?.addEventListener("input", (event) => {
    if (event.target.id === "search-input") {
      S.filters.query = event.target.value;
      S.limit = 60;
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => renderPoolAndCounts(), 110);
    } else if (event.target.id === "list-search") {
      S.listQuery = event.target.value;
      window.clearTimeout(listSearchTimer);
      listSearchTimer = window.setTimeout(() => {
        if (S.view === "admin") {
          syncListFormValues();
          render();
        }
      }, 120);
    } else if (event.target.id === "recover-secret") {
      S.recoverSecret = event.target.value;
    } else if (event.target.closest("#list-form")) {
      const form = event.target.closest("#list-form");
      if (event.target.name === "name") {
        const preview = form.querySelector(".list-form__preview h3");
        const panel = $("#list-panel-title");
        const value = event.target.value || "Nueva entrada";
        if (preview) preview.textContent = value;
        if (panel) panel.textContent = value;
      } else if (event.target.name === "price") {
        const price = form.querySelector(".list-form__preview .list-editor__price strong");
        if (price) price.textContent = String(Number(event.target.value) || 0);
      }
    } else if (event.target.closest("#admin-settings-form")) {
      const form = event.target.closest("#admin-settings-form");
      const errorNode = form.querySelector("[data-settings-error]");
      if (errorNode) errorNode.hidden = true;
      if (event.target.name === "budget" || event.target.name === "minSpend") {
        scheduleSettingsPreview(form, { mode: "admin", leagueId: S.league?.id || null });
      } else if (event.target.name === "maxParticipants") {
        updateSettingsWarning(form, "admin");
      }
    }
  });

  main?.addEventListener("change", (event) => {
    if (event.target.id === "filter-mega") {
      S.filters.mega = event.target.value;
      S.limit = 60;
      renderPoolAndCounts();
    } else if (event.target.id === "filter-price") {
      S.filters.price = event.target.value;
      S.limit = 60;
      renderPoolAndCounts();
    } else if (event.target.id === "filter-sort") {
      S.filters.sort = event.target.value;
      S.limit = 60;
      renderPoolAndCounts();
    } else if (event.target.matches("[data-fav-sort]")) {
      S.favoriteSort = event.target.value;
      commitFavoriteSort();
      renderPoolAndCounts();
      $("[data-fav-sort]")?.focus({ preventScroll: true });
    } else if (event.target.matches('[name="saveToMaster"]') && S.listForm) {
      S.listForm.saveToMaster = event.target.checked;
      const label = $("#list-save-label");
      if (label) label.textContent = listSaveLabel(S.listForm);
    } else if (event.target.matches('[name="isMega"]') && S.listForm) {
      const sprite = document.querySelector(".list-form__preview .sprite-disc");
      if (sprite) sprite.classList.toggle("sprite-disc--mega", event.target.checked);
    }
  });

  main?.addEventListener("submit", (event) => {
    if (event.target.id === "login-form") {
      event.preventDefault();
      handleLogin(event.target);
    } else if (event.target.id === "join-form") {
      event.preventDefault();
      handleJoin(event.target);
    } else if (event.target.id === "recover-form") {
      event.preventDefault();
      handleRecover(event.target);
    } else if (event.target.id === "admin-settings-form") {
      event.preventDefault();
      handleAdminSettingsSubmit(event.target);
    }
  });

  document.addEventListener("error", (event) => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement)) return;
    const disc = image.closest(".sprite-disc");
    if (!disc) return;
    const initial = disc.dataset.initial || "?";
    image.remove();
    disc.classList.add("sprite-disc--missing");
    disc.dataset.initial = initial;
  }, true);

  main?.addEventListener("pointerdown", startFavoriteDrag);
  document.addEventListener("pointermove", updateFavoriteDrag, { passive: false });
  document.addEventListener("pointerup", () => endFavoriteDrag(true));
  document.addEventListener("pointercancel", () => endFavoriteDrag(false));

  document.addEventListener("keydown", (event) => {
    const dragHandle = event.target.closest?.("[data-fav-drag]");
    if (dragHandle && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      moveFavoriteBy(dragHandle.dataset.favDrag, event.key === "ArrowUp" ? -1 : 1);
      return;
    }
    const tag = document.activeElement?.tagName?.toLowerCase();
    const editing = ["input", "textarea", "select"].includes(tag);
    if (event.key === "/" && !editing && !$("#modal")?.open) {
      event.preventDefault();
      $("#search-input")?.focus();
    }
  });

  $("#identity-chip")?.addEventListener("click", () => {
    if (!S.league) {
      if (S.view === "archive" && !S.archiveId && S.identityMembership) {
        const membership = S.identityMembership;
        window.location.hash = membership.league.status === "archived"
          ? `#/archive/${membership.league.id}`
          : "#/draft";
      }
      return;
    }
    if (S.league.status === "registration") openSelfRenameDialog();
    else {
      const participant = S.participants.find((item) => isOwnParticipant(item.id));
      showToast(participant ? `Estás dentro como ${participant.name}. El nombre queda bloqueado durante el draft.` : "No estás dentro de esta liga.");
    }
  });

  window.addEventListener("hashchange", () => {
    S.view = parseRoute().view;
    S.listForm = null;
    S.listQuery = "";
    S.listFilter = "all";
    closeModal();
    renderLoading();
    window.scrollTo(0, 0);
    refresh();
  });

  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE.favorites) {
      S.favorites = loadFavorites();
      if (["draft", "teams"].includes(S.view)) render();
    } else if (event.key === STORAGE.favoriteSort) {
      S.favoriteSort = loadFavoriteSort();
      if (S.view === "draft") render();
    } else if (event.key === STORAGE.identity) {
      S.identity = loadIdentity();
      render();
    }
  });

  window.addEventListener("online", async () => {
    S.online = true;
    updateBanner();
    syncListFormValues();
    if (S.league && S.view !== "admin" && S.view !== "rules") {
      try {
        await loadMasterEntries();
      } catch (error) {
        /* refresh mostrará el aviso o conservará la copia */
      }
    }
    refresh();
  });

  window.addEventListener("offline", () => {
    S.online = false;
    updateBanner();
  });

  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState === "visible" && CONFIGURED) {
      syncListFormValues();
      if (S.league && S.view !== "admin" && S.view !== "rules") {
        try {
          await loadMasterEntries();
        } catch (error) {
          /* refresh mostrará el aviso o conservará la copia */
        }
      }
      refresh();
    }
  });
}

async function boot() {
  S.favorites = loadFavorites();
  S.favoriteSort = loadFavoriteSort();
  S.identity = loadIdentity();

  const url = new URL(window.location.href);
  const token = url.searchParams.get("token");
  if (token !== null) {
    S.inviteToken = token;
    storageSet(STORAGE.invite, token);
    url.searchParams.delete("token");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  } else {
    S.inviteToken = storageGet(STORAGE.invite);
  }

  const [routeHash, routeQuery = ""] = window.location.hash.split("?");
  if (routeHash === "#/recover") {
    const secret = new URLSearchParams(routeQuery).get("secret");
    if (secret) S.recoverSecret = secret;
    if (routeQuery) {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#/recover`);
    }
  }

  bindEvents();

  try {
    await loadCatalog();
  } catch (error) {
    S.error = error;
    renderErrorPage(error);
    return;
  }

  if (!CONFIGURED) {
    render();
    return;
  }

  try {
    const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm");
    supabase = createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  } catch (error) {
    S.error = new Error(`No se pudo cargar el SDK de Supabase. Comprueba la conexión. (${error.message})`);
    renderErrorPage(S.error);
    return;
  }

  supabase.auth.onAuthStateChange(() => {
    window.setTimeout(async () => {
      await refreshAuth();
      try {
        await loadMasterEntries();
      } catch (error) {
        /* la recarga normal mostrará el aviso o el error */
      }
      await refresh();
    }, 0);
  });

  await refreshAuth();
  try {
    await loadMasterEntries();
  } catch (error) {
    S.error = error;
    renderErrorPage(error);
    return;
  }
  await refresh();
}

boot();
