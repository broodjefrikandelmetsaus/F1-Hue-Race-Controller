const API = "https://api.openf1.org/v1";
const $ = (id) => document.getElementById(id);
const state = {
  year: new Date().getFullYear(),
  meetings: [], sessions: [], meeting: null, session: null,
  calendarLastChecked: 0, calendarRefreshTimer: null, calendarRefreshing: false,
  events: [], drivers: new Map(), results: [], duration: 0,
  offset: Number(localStorage.getItem("fh_offset") || 0),
  standby: localStorage.getItem("fh_standby") !== "false",
  standbySettings: JSON.parse(localStorage.getItem("fh_standby_settings") || "null") || {mode:"color",color:"#e10600",kelvin:2700,brightness:65},
  hueGroups: [], hueLights: [],
  excludedHueLights: new Set(JSON.parse(localStorage.getItem("fh_hue_excluded_lights") || "[]")),
  selectedHueLights: new Set(JSON.parse(localStorage.getItem("fh_hue_selected_lights") || "[]")),
  selectedHueGroupKeys: new Set(JSON.parse(localStorage.getItem("fh_hue_selected_groups") || "[]")),
  hueEffectToken: 0, hueEffectPromise: null, hueRestoring: false,
  resultsRevealed: false,
  selectedHueGroupId: localStorage.getItem("fh_hue_group_id") || "",
  selectedHueGroupType: localStorage.getItem("fh_hue_group_type") || "",
  selectedHueGroupName: localStorage.getItem("fh_hue_group_name") || "",
  selectedHueGroupedLightId: localStorage.getItem("fh_hue_grouped_light_id") || "",
  enabled: new Set(JSON.parse(localStorage.getItem("fh_enabled") || '["FLAG_GREEN","FLAG_YELLOW","FLAG_RED","FLAG_CHEQUERED","SAFETY_CAR","VSC","PENALTY","INCIDENT","FASTEST_LAP"]')),
  effects: JSON.parse(localStorage.getItem("fh_effects") || "null") || {
    GREEN:{enabled:true,colors:["#31dc86"]},
    YELLOW:{enabled:true,colors:["#ffd34e"]},
    RED:{enabled:true,colors:["#ff4d5d"]},
    GREEN_YELLOW:{enabled:true,colors:["#31dc86","#ffd34e"]},
    CHEQUERED:{enabled:true,colors:["#eaf0f8","#192338"]},
    BLUE:{enabled:true,colors:["#4d87ff"]}
  },
  effectOrder: JSON.parse(localStorage.getItem("fh_effect_order") || "null") || ["GREEN","YELLOW","RED","GREEN_YELLOW","CHEQUERED","BLUE"],
  winnerEffectMode: localStorage.getItem("fh_winner_effect_mode") || "team",
  winnerTestSelection: "",
  safetyCarLeftLightId: localStorage.getItem("fh_sc_left") || "",
  safetyCarRightLightId: localStorage.getItem("fh_sc_right") || "",
  beaconSequence: JSON.parse(localStorage.getItem("fh_beacon_sequence") || "null") || {
    steps: Array.from({length:9}, () => ({lightId:"", color:"#FF9D00", effect:"flash"})),
    stepMs: 180, gapMs: 70
  },
  playing: false, anchor: 0, pausedAt: 0, current: 0, fired: new Set(), timer: null, toastTimer: null
};
const EVENT_META = {
  FLAG_GREEN:{label:"Groene vlag",icon:"🟢",tone:"green",color:"#31dc86"},
  FLAG_YELLOW:{label:"Gele vlag",icon:"🟡",tone:"yellow",color:"#ffd34e"},
  FLAG_DOUBLE_YELLOW:{label:"Dubbel geel",icon:"🟡",tone:"yellow",color:"#ffd34e"},
  FLAG_RED:{label:"Rode vlag",icon:"🔴",tone:"red",color:"#ff4d5d"},
  FLAG_BLUE:{label:"Blauwe vlag",icon:"🔵",tone:"blue",color:"#4d87ff"},
  FLAG_BLACK:{label:"Zwarte vlag",icon:"⚫",tone:"orange",color:"#9aa5b5"},
  FLAG_BLACK_WHITE:{label:"Zwart-wit vlag",icon:"◐",tone:"orange",color:"#e5eaf2"},
  FLAG_CHEQUERED:{label:"Finishvlag",icon:"🏁",tone:"orange",color:"#e5eaf2"},
  SAFETY_CAR:{label:"Safety Car",icon:"🚗",tone:"yellow",color:"#ffd34e"},
  VSC:{label:"Virtual Safety Car",icon:"⚠️",tone:"yellow",color:"#ffd34e"},
  VSC_END:{label:"VSC beëindigd",icon:"🟢",tone:"green",color:"#31dc86"},
  SAFETY_CAR_END:{label:"Safety Car naar binnen",icon:"🟢",tone:"green",color:"#31dc86"},
  PENALTY:{label:"Straf / waarschuwing",icon:"⚖️",tone:"red",color:"#ff4d5d"},
  INCIDENT:{label:"Incident",icon:"⚠️",tone:"orange",color:"#ff8a55"},
  FASTEST_LAP:{label:"Snelste ronde",icon:"⏱️",tone:"blue",color:"#4d87ff"},
  SESSION:{label:"Race Control",icon:"🏁",tone:"orange",color:"#ff8a55"}
};
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function api(path, params) {
  const url = new URL(API + "/" + path);
  Object.entries(params).forEach(([k,v])=>url.searchParams.set(k, String(v)));
  const controller = new AbortController();
  const timeout = setTimeout(()=>controller.abort(), 22000);
  try {
    const response = await fetch(url, {signal:controller.signal, headers:{Accept:"application/json"}});
    if (!response.ok) throw new Error("OpenF1 antwoordde met HTTP " + response.status);
    return await response.json();
  } finally { clearTimeout(timeout); }
}

async function loadHueConnectionStatus() {
  const endpoint = "https://iimpesmlfjqerweuqmsj.supabase.co/functions/v1/hue-connection-status";
  const stateEl = $("hueConnectionState");
  const titleEl = $("hueConnectionTitle");
  const copyEl = $("hueConnectionCopy");
  const buttonEl = $("hueConnectButton");
  try {
    const response = await fetch(endpoint, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!response.ok) throw new Error("Hue-status niet bereikbaar");
    const status = await response.json();
    if (status.linked) {
      if (stateEl) { stateEl.textContent = "ACCOUNT GEKOPPELD"; stateEl.classList.add("connected"); }
      if (titleEl) titleEl.textContent = "Je Philips Hue-account is gekoppeld";
      if (copyEl) copyEl.textContent = "De beveiligde Hue-autorisatie is gevonden. Bij het zoeken naar lampen registreert de app automatisch de Bridge via de Remote API.";
      if (buttonEl) { buttonEl.textContent = "Account gekoppeld · bediening volgt"; buttonEl.disabled = true; }
      const deviceButton = $("hueLoadDevicesButton");
      if (deviceButton) deviceButton.disabled = false;
    } else {
      if (stateEl) stateEl.textContent = "NIET GEKOPPELD";
      if (titleEl) titleEl.textContent = "Je Hue-account is nog niet gekoppeld";
      if (copyEl) copyEl.textContent = "Koppel je Philips Hue-account om de beveiligde autorisatie op te slaan.";
      if (buttonEl) { buttonEl.textContent = "Hue-account koppelen"; buttonEl.disabled = false; }
    }
  } catch (error) {
    if (stateEl) stateEl.textContent = "STATUS ONBEKEND";
    if (titleEl) titleEl.textContent = "Hue-verbindingsstatus niet beschikbaar";
    if (copyEl) copyEl.textContent = "Controleer je internetverbinding en probeer de app opnieuw te openen.";
    if (buttonEl) { buttonEl.textContent = "Status opnieuw proberen"; buttonEl.disabled = false; }
  }
}
 
async function fetchHueResource(resource) {
  const response = await fetch("https://iimpesmlfjqerweuqmsj.supabase.co/functions/v1/hue-bridge-resources?resource=" + encodeURIComponent(resource), {
    headers: { Accept: "application/json" }, cache: "no-store"
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || "Hue-resource kon niet worden geladen.");
    error.code = result.code;
    error.status = result.status;
    throw error;
  }
  return Array.isArray(result.data) ? result.data : [];
}

function saveHueGroupSelections(keys) {
  state.selectedHueGroupKeys = new Set(keys);
  localStorage.setItem("fh_hue_selected_groups", JSON.stringify([...state.selectedHueGroupKeys]));
  const chosen = state.hueGroups.filter(group => state.selectedHueGroupKeys.has(group.kind + ":" + group.id));
  const totalLights = [...new Set(chosen.flatMap(group => group.lightIds || []))].length;
  const copy = $("hueRoomCopy");
  if (copy) copy.textContent = chosen.length
    ? "✓ " + chosen.map(group => group.name).join(", ") + " geselecteerd · " + totalLights + " unieke lamp(en) tegelijk."
    : "Selecteer één of meer kamers of zones. Je kunt ook losse lampen aanvinken.";
}
function renderHueGroups(groups) {
  const picker = $("hueRoomOptions");
  const count = $("hueRoomCount");
  if (!picker || !count) return;
  state.hueGroups = groups;
  count.textContent = groups.length + " kamer(s) / zone(s)";
  if (!groups.length) {
    picker.innerHTML = '<div class="device-empty">Geen Hue-kamers of zones gevonden</div>';
    saveHueGroupSelections([]);
    $("hueRoomCopy").textContent = "De Bridge heeft geen kamers of zones teruggegeven.";
    return;
  }
  const validKeys = new Set(groups.filter(group => group.lightIds?.length).map(group => group.kind + ":" + group.id));
  state.selectedHueGroupKeys = new Set([...state.selectedHueGroupKeys].filter(key => validKeys.has(key)));
  if (!state.selectedHueGroupKeys.size) {
    const preferredTV = groups.find(group => group.lightIds?.length && group.name.trim().toLowerCase() === "tv") ||
      groups.find(group => group.lightIds?.length && group.name.toLowerCase().includes("tv"));
    if (preferredTV) state.selectedHueGroupKeys.add(preferredTV.kind + ":" + preferredTV.id);
  }
  picker.innerHTML = groups.map(group => {
    const key = group.kind + ":" + group.id;
    const label = group.name + (group.kind === "room" ? " · Kamer" : " · Zone");
    const unavailable = !group.lightIds?.length;
    const checked = state.selectedHueGroupKeys.has(key) ? " checked" : "";
    return '<div class="hue-group-card' + (unavailable ? ' is-disabled' : '') + '">' +
      '<label class="hue-room-option"><input type="checkbox" data-hue-group-key="' + escapeHtml(key) + '"' + checked +
      (unavailable ? " disabled" : "") + '><span><b>' + escapeHtml(label) + '</b><small>' +
      (unavailable ? "Geen lampen gevonden" : group.lightIds.length + " apparaat/apparaten") + '</small></span></label>' +
      (unavailable ? "" : '<button type="button" class="hue-group-expand" data-hue-group-expand="' + escapeHtml(key) +
      '" aria-expanded="false">Bekijk apparaten ▾</button><div class="hue-group-members" data-hue-group-members="' + escapeHtml(key) + '" hidden></div>') +
      '</div>';
  }).join("");
  picker.querySelectorAll("[data-hue-group-key]").forEach(input => input.addEventListener("change", () => {
    const keys = new Set(state.selectedHueGroupKeys);
    if (input.checked) keys.add(input.dataset.hueGroupKey); else keys.delete(input.dataset.hueGroupKey);
    saveHueGroupSelections(keys);
    toast(keys.size + " Hue-kamer(s)/zone(s) geselecteerd.");
  }));
  picker.querySelectorAll("[data-hue-group-expand]").forEach(button => button.addEventListener("click", () => {
    const key = button.dataset.hueGroupExpand;
    const group = state.hueGroups.find(item => item.kind + ":" + item.id === key);
    const container = picker.querySelector('[data-hue-group-members="' + key + '"]');
    if (!group || !container) return;
    const opening = container.hidden;
    container.hidden = !opening;
    button.setAttribute("aria-expanded", String(opening));
    button.textContent = opening ? "Verberg apparaten ▴" : "Bekijk apparaten ▾";
    if (opening) renderHueGroupLights(group, container);
  }));
  saveHueGroupSelections(state.selectedHueGroupKeys);
}

async function loadHueDevices() {
  const button = $("hueLoadDevicesButton");
  const list = $("hueDeviceList");
  if (!button || !list) return;
  button.disabled = true;
  button.textContent = "Hue-apparaten zoeken…";
  list.innerHTML = '<div class="device-empty">Verbinding maken met de Hue Bridge…</div>';
  const roomCount = $("hueRoomCount");
  const roomSelect = $("hueRoomOptions");
  if (roomCount) roomCount.textContent = "Kamers ophalen…";
  if (roomSelect) roomSelect.disabled = true;
  try {
    // This first request can perform the one-time Remote API Bridge registration.
    const lights = await fetchHueResource("light");
    state.hueLights = lights;
    renderSafetyCarPicker();
    renderEffectSettings();
    if (!lights.length) {
      list.innerHTML = '<div class="device-empty">De Bridge reageert, maar er zijn geen lampen gevonden.</div>';
    } else {
      const validIds = new Set(lights.map(light => light.id).filter(Boolean));
      state.selectedHueLights = new Set([...state.selectedHueLights].filter(id => validIds.has(id)));
      localStorage.setItem("fh_hue_selected_lights", JSON.stringify([...state.selectedHueLights]));
      list.innerHTML = '<div class="device-summary">' + lights.length + ' Hue-lamp(en) gevonden · ' +
        state.selectedHueLights.size + ' geselecteerd</div>' +
        lights.map(light => {
          const caps = light.hasColor ? "Kleur" : (light.hasColorTemperature ? "Wittemperatuur" : "Wit / dimbaar");
          const status = light.on === null ? "Status onbekend" : (light.on ? "Aan" : "Uit");
          const brightness = light.brightness === null ? "" : " · " + Math.round(light.brightness) + "%";
          const checked = state.selectedHueLights.has(light.id) ? " checked" : "";
          return '<label class="hue-device-row hue-device-selectable"><input class="hue-light-checkbox" type="checkbox" data-hue-light-id="' +
            escapeHtml(light.id) + '"' + checked + '><span class="device-bulb">●</span><span class="device-info"><b>' +
            escapeHtml(light.name) + '</b><small>' + caps + ' · ' + status + brightness + '</small></span></label>';
        }).join("");
      list.querySelectorAll("[data-hue-light-id]").forEach(input => input.addEventListener("change", () => {
        const id = input.dataset.hueLightId;
        if (input.checked) state.selectedHueLights.add(id);
        else state.selectedHueLights.delete(id);
        localStorage.setItem("fh_hue_selected_lights", JSON.stringify([...state.selectedHueLights]));
        const summary = list.querySelector(".device-summary");
        if (summary) summary.textContent = lights.length + " Hue-lamp(en) gevonden · " + state.selectedHueLights.size + " geselecteerd";
      }));
    }

    // Load rooms, zones and their grouped-light control resources after registration.
    const [roomsResult, zonesResult, groupedResult, devicesResult] = await Promise.allSettled([
      fetchHueResource("room"), fetchHueResource("zone"),
      fetchHueResource("grouped_light"), fetchHueResource("device")
    ]);
    const rooms = roomsResult.status === "fulfilled" ? roomsResult.value : [];
    const zones = zonesResult.status === "fulfilled" ? zonesResult.value : [];
    const groupedLights = groupedResult.status === "fulfilled" ? groupedResult.value : [];
    const devices = devicesResult.status === "fulfilled" ? devicesResult.value : [];
    // Hue API v2 links resources with rid/rtype (not id/type).
    const linkId = item => item?.rid || item?.id || "";
    const linkType = item => item?.rtype || item?.type || "";
    const deviceLights = new Map(devices.map(device => [
      device.id, (device.services || []).filter(service => linkType(service) === "light").map(linkId).filter(Boolean)
    ]));
    const groupResources = [
      ...rooms.map(group => ({ ...group, kind: "room" })),
      ...zones.map(group => ({ ...group, kind: "zone" }))
    ];
    const groups = groupResources.map(group => {
      const service = Array.isArray(group.services) ? group.services.find(item => linkType(item) === "grouped_light") : null;
      const ownerMatch = groupedLights.find(item => item.owner && linkId(item.owner) === group.id &&
        (!linkType(item.owner) || linkType(item.owner) === group.kind));
      const lightIds = [...new Set((group.children || []).flatMap(child => {
        const id = linkId(child), type = linkType(child);
        if (type === "light") return id ? [id] : [];
        if (type === "device") return deviceLights.get(id) || [];
        return [];
      }))];
      return {
        id: group.id, kind: group.kind,
        name: group.name || (group.kind === "room" ? "Naamloze kamer" : "Naamloze zone"),
        groupedLightId: service?.id || ownerMatch?.id || "", lightIds
      };
    }).sort((a,b) => a.name.localeCompare(b.name, "nl"));
    renderHueGroups(groups);

    const roomLoadFailed = roomsResult.status === "rejected" && zonesResult.status === "rejected";
    if (roomLoadFailed) {
      $("hueRoomCount").textContent = "Niet beschikbaar";
      $("hueRoomCopy").textContent = "De lampen zijn geladen, maar Hue gaf de kamers en zones niet terug. Probeer opnieuw.";
    }
    button.textContent = "Hue-apparaten vernieuwen";
    toast(lights.length + " lamp(en) · " + groups.length + " kamer(s) / zone(s) gevonden.");
  } catch (error) {
    if (error.code === "reauthorize") {
      list.innerHTML = '<div class="device-error">De Hue-toestemming moet opnieuw worden bevestigd. Koppel je account opnieuw.</div>';
    } else if (error.code === "refresh_failed") {
      list.innerHTML = '<div class="device-error">De beveiligde Hue-toegang kon niet worden vernieuwd. Probeer later opnieuw.</div>';
    } else if (error.code === "remote_linkbutton_failed") {
      list.innerHTML = '<div class="device-error">Philips Hue kon de Bridge-autorisatie op afstand niet openen (HTTP ' + error.status + '). Je account blijft gekoppeld; er zijn geen lampen aangestuurd.</div>';
    } else if (["bridge_registration_failed","bridge_registration_rejected","bridge_linkbutton_not_ready"].includes(error.code)) {
      list.innerHTML = '<div class="device-error">Philips Hue heeft de Bridge-registratie nog niet afgerond. Je account blijft gekoppeld; probeer straks opnieuw. Er zijn geen lampen aangestuurd.</div>';
    } else {
      list.innerHTML = '<div class="device-error">' + escapeHtml(error.message || "Hue Bridge niet bereikbaar.") + '</div>';
    }
    button.textContent = "Opnieuw proberen";
    if (roomCount) roomCount.textContent = "Niet geladen";
    if (roomSelect) roomSelect.disabled = true;
  } finally {
    button.disabled = false;
  }
}
function setStatus(message, busy=false) {
  $("dataStatus").textContent = message;
  $("loadRaceButton").disabled = busy || !state.session || sessionStatus(state.session) !== "AFGELOPEN";
  $("loadRaceButton").innerHTML = busy ? "⏳ Events ophalen…" : "<span>↗</span> Laad race-events";
}
function toast(message) {
  const el = $("toast"); el.textContent = message; el.classList.add("show");
  clearTimeout(state.toastTimer); state.toastTimer = setTimeout(()=>el.classList.remove("show"), 3100);
}
function formatClock(seconds) {
  seconds = Math.max(0, Math.floor(Number(seconds)||0));
  const h = Math.floor(seconds/3600), m = Math.floor((seconds%3600)/60), s = seconds%60;
  return h ? [h,m,s].map(v=>String(v).padStart(2,"0")).join(":") : [m,s].map(v=>String(v).padStart(2,"0")).join(":");
}
function driverName(number) {
  if (number == null) return "Onbekende coureur";
  const d = state.drivers.get(Number(number));
  return d?.full_name || d?.broadcast_name || ("Coureur #" + number);
}
function driverTeam(number) { return state.drivers.get(Number(number))?.team_name || ""; }
const COUNTRY_NAMES = {
  AUS:"Australië", AUT:"Oostenrijk", BEL:"België", BRA:"Brazilië", CAN:"Canada", CHN:"China",
  DEN:"Denemarken", ESP:"Spanje", FIN:"Finland", FRA:"Frankrijk", GBR:"Verenigd Koninkrijk",
  GER:"Duitsland", ITA:"Italië", JPN:"Japan", MEX:"Mexico", MON:"Monaco", NED:"Nederland",
  NZL:"Nieuw-Zeeland", POL:"Polen", POR:"Portugal", SUI:"Zwitserland", THA:"Thailand",
  UAE:"Verenigde Arabische Emiraten", USA:"Verenigde Staten", ARG:"Argentinië", KOR:"Zuid-Korea",
  RUS:"Rusland", SWE:"Zweden", NOR:"Noorwegen", IRL:"Ierland", CZE:"Tsjechië",
  HUN:"Hongarije", RSA:"Zuid-Afrika", IND:"India", MAL:"Maleisië", SIN:"Singapore",
  TUR:"Turkije", COL:"Colombia", VEN:"Venezuela", ECU:"Ecuador", URU:"Uruguay",
  PAR:"Paraguay", CHI:"Chili", LUX:"Luxemburg"
};
const COUNTRY_PALETTES = {
  AUS:["#00008B","#FFFFFF","#E4002B"], AUT:["#ED2939","#FFFFFF","#ED2939"],
  BEL:["#ED2939","#111111","#FAE042"], BRA:["#009739","#FFDF00","#002776"],
  CAN:["#FF0000","#FFFFFF","#FF0000"], CHN:["#DE2910","#FFDE00","#DE2910"],
  DEN:["#C60C30","#FFFFFF","#C60C30"], ESP:["#AA151B","#F1BF00","#AA151B"],
  FIN:["#FFFFFF","#003580","#FFFFFF"], FRA:["#0055A4","#FFFFFF","#EF4135"],
  GBR:["#012169","#FFFFFF","#C8102E"], GER:["#DD0000","#111111","#FFCE00"],
  ITA:["#009246","#FFFFFF","#CE2B37"], JPN:["#FFFFFF","#BC002D","#FFFFFF"],
  MEX:["#006847","#FFFFFF","#CE1126"], MON:["#CE1126","#FFFFFF","#CE1126"],
  NED:["#AE1C28","#FFFFFF","#21468B"], NZL:["#00247D","#FFFFFF","#CC142B"],
  POL:["#FFFFFF","#DC143C","#FFFFFF"], POR:["#006600","#FF0000","#FFCC00"],
  SUI:["#FF0000","#FFFFFF","#FF0000"], THA:["#A51931","#FFFFFF","#2D2A4A"],
  UAE:["#00732F","#FFFFFF","#FF0000","#000000"], USA:["#3C3B6E","#FFFFFF","#B22234"],
  ARG:["#74ACDF","#FFFFFF","#74ACDF"], KOR:["#FFFFFF","#CD2E3A","#0047A0"],
  SWE:["#006AA7","#FECC00","#006AA7"], NOR:["#BA0C2F","#FFFFFF","#00205B"],
  CZE:["#FFFFFF","#D7141A","#11457E"], HUN:["#CE2939","#FFFFFF","#477050"],
  RSA:["#007749","#FFB81C","#DE3831","#002395"], IND:["#FF9933","#FFFFFF","#138808"],
  MAL:["#CC0001","#FFFFFF","#010066"], SIN:["#EF3340","#FFFFFF"],
  TUR:["#E30A17","#FFFFFF","#E30A17"], COL:["#FCD116","#003893","#CE1126"],
  VEN:["#FCE300","#003DA5","#CF142B"], ECU:["#FFDD00","#034EA2","#ED1C24"],
  URU:["#FFFFFF","#0038A8","#FFFFFF"], PAR:["#D52B1E","#FFFFFF","#0038A8"],
  CHI:["#FFFFFF","#D52B1E","#0039A6"], LUX:["#ED2939","#FFFFFF","#00A1DE"]
};
// Vaste teamidentiteitskleuren: geen kleurdetectie uit de actuele autolivery.
const TEAM_PALETTES = {
  "McLaren":["#FF8000","#292929","#FFFFFF"],
  "Ferrari":["#E80020","#FFF200","#111111"],
  "Red Bull Racing":["#003DA5","#FFD700","#E10600"],
  "Mercedes":["#000000","#00A19B","#C8CCCE"],
  "Aston Martin":["#00594F","#CEDC00","#111111"],
  "Alpine":["#0090FF","#FF87BC","#FFFFFF"],
  "Williams":["#00A3E0","#041E42","#FFFFFF"],
  "Racing Bulls":["#1769FF","#FFFFFF","#0B1B3A"],
  "Haas":["#E6002B","#FFFFFF","#111111"],
  "Audi":["#B6B9BD","#F50537","#111111"],
  "Cadillac":["#111111","#FFFFFF","#A8A9AD"]
};
const TEAM_ALIASES = [
  ["McLaren",["mclaren"]],
  ["Ferrari",["ferrari"]],
  ["Red Bull Racing",["red bull"]],
  ["Mercedes",["mercedes"]],
  ["Aston Martin",["aston martin"]],
  ["Alpine",["alpine"]],
  ["Williams",["williams"]],
  ["Racing Bulls",["racing bulls","visa cash app rb","visa cash app racing bulls"]],
  ["Haas",["haas"]],
  ["Audi",["audi","kick sauber","sauber"]],
  ["Cadillac",["cadillac"]]
];
function teamPaletteInfo(teamName){
  const normalized=String(teamName||"").toLowerCase();
  const match=TEAM_ALIASES.find(([,aliases])=>aliases.some(alias=>normalized.includes(alias)));
  return match
    ? {name:match[0],palette:TEAM_PALETTES[match[0]],known:true}
    : {name:teamName||"Onbekend team",palette:["#E10600","#FFFFFF","#111111"],known:false};
}
function countryPaletteInfo(countryCode){
  const rawCode=String(countryCode||"").toUpperCase();
  const code=({DEU:"GER",DE:"GER",BE:"BEL"})[rawCode]||rawCode;
  return {
    name:COUNTRY_NAMES[code]||code||"Nationaliteit onbekend",
    code,
    palette:COUNTRY_PALETTES[code]||["#1D3557","#FFFFFF","#D62828"],
    known:Boolean(COUNTRY_PALETTES[code])
  };
}
function winnerPaletteInfo(driver,mode=state.winnerEffectMode){
  return mode==="country"
    ? {...countryPaletteInfo(driver?.country_code),mode:"country"}
    : {...teamPaletteInfo(driver?.team_name),mode:"team"};
}
function renderWinnerControls(){
  const teamButton=$("winnerTeamModeButton"),countryButton=$("winnerCountryModeButton");
  if(teamButton){
    const active=state.winnerEffectMode==="team";
    teamButton.classList.toggle("active",active);
    teamButton.setAttribute("aria-pressed",String(active));
  }
  if(countryButton){
    const active=state.winnerEffectMode==="country";
    countryButton.classList.toggle("active",active);
    countryButton.setAttribute("aria-pressed",String(active));
  }
  const note=$("winnerModeNote");
  if(note)note.textContent=state.winnerEffectMode==="team"
    ?"Bij de finish gebruikt de app automatisch de vaste kleuren van het team van P1."
    :"Bij de finish gebruikt de app automatisch de vlagkleuren van het land van P1.";
}
function renderWinnerTestOptions(){
  const select=$("winnerTestSelection");
  if(!select)return;
  const previous=state.winnerTestSelection;
  const entries=state.winnerEffectMode==="team"
    ? Object.keys(TEAM_PALETTES).map(name=>[name,name])
    : Object.keys(COUNTRY_PALETTES).map(code=>[code,COUNTRY_NAMES[code]||code]);
  const sorted=entries.sort((a,b)=>a[1].localeCompare(b[1],"nl"));
  select.innerHTML='<option value="">Kies een kleurenset om te testen</option>'+
    sorted.map(([value,label])=>'<option value="'+escapeHtml(value)+'">'+escapeHtml(label)+'</option>').join("");
  if(sorted.some(([value])=>value===previous))select.value=previous;
  else {select.value="";state.winnerTestSelection="";}
}
function setWinnerEffectMode(mode){
  if(!["team","country"].includes(mode))return;
  state.winnerEffectMode=mode;
  localStorage.setItem("fh_winner_effect_mode",mode);
  state.winnerTestSelection="";
  renderWinnerControls();
  renderWinnerTestOptions();
}
function isBlackWinnerColor(color){
  const value=String(color||"").trim().toLowerCase();
  if(!/^#[0-9a-f]{6}$/.test(value))return false;
  const r=parseInt(value.slice(1,3),16),g=parseInt(value.slice(3,5),16),b=parseInt(value.slice(5,7),16);
  // Treat black and charcoal as off, but preserve dark blue/navy hues.
  return Math.max(r,g,b)<=48 && Math.max(r,g,b)-Math.min(r,g,b)<=12;
}
function previewWinnerColors(name,palette,caption){
  $("lightPreview").querySelectorAll("span").forEach((el,index)=>{
    const color=palette[index%palette.length];
    el.style.background=isBlackWinnerColor(color)?"#000000":color;
    el.style.opacity=isBlackWinnerColor(color)?"0.28":"1";
    el.style.animation="none";
    void el.offsetWidth;
    el.style.animation="lightFlash .42s ease-in-out 3";
    el.style.animationDelay=(index*35)+"ms";
  });
  $("previewName").textContent=name;
  $("previewCaption").textContent=caption;
  localStorage.setItem("fh_last_preview",JSON.stringify({name,palette,caption}));
}
function restoreLastPreview(){
  try{
    const saved=JSON.parse(localStorage.getItem("fh_last_preview")||"null");
    if(saved?.name&&Array.isArray(saved.palette)&&saved.palette.length){
      previewWinnerColors(saved.name,saved.palette,saved.caption||"Laatste verstuurde effect.");
      return true;
    }
  }catch(_){}
  return false;
}
function testWinnerEffect(){
  const selected=$("winnerTestSelection")?.value||"";
  if(!selected){toast("Kies eerst een team of land om te testen.");return;}
  const info=state.winnerEffectMode==="team"
    ? {name:selected,palette:TEAM_PALETTES[selected],known:true,mode:"team"}
    : {...countryPaletteInfo(selected),mode:"country"};
  if(!info.palette){toast("Voor deze selectie zijn geen kleuren gevonden.");return;}
  const typeLabel=info.mode==="team"?"Teamtest":"Landtest";
  previewWinnerColors("TEST · "+info.name,info.palette,
    typeLabel+" · vaste team-/vlagkleuren. Dit verandert de automatische winnaar niet.");
  state.hueEffectPromise=sendWinnerCelebration(info.palette);
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function raceControlType(item) {
  const flag = String(item.flag||"").toUpperCase().replaceAll(" ","_");
  const msg = String(item.message||"").toUpperCase();
  const category = String(item.category||"").toUpperCase().replace(/[^A-Z]/g,"");
  if (flag.includes("CHEQUERED") || msg.includes("CHEQUERED")) return "FLAG_CHEQUERED";
  if (flag.includes("BLACK_AND_WHITE") || msg.includes("BLACK AND WHITE")) return "FLAG_BLACK_WHITE";
  if (flag.includes("DOUBLE_YELLOW") || msg.includes("DOUBLE YELLOW")) return "FLAG_DOUBLE_YELLOW";
  if (flag.includes("GREEN_AND_YELLOW") || msg.includes("GREEN AND YELLOW")) return "FLAG_GREEN_YELLOW";
  if (flag === "GREEN" || msg.includes("GREEN FLAG") || msg.includes("GREEN LIGHT")) return "FLAG_GREEN";
  if (flag === "YELLOW" || msg.includes("YELLOW FLAG")) return "FLAG_YELLOW";
  if (flag === "RED" || msg.includes("RED FLAG")) return "FLAG_RED";
  if (flag === "BLUE" || msg.includes("BLUE FLAG")) return "FLAG_BLUE";
  if (flag === "BLACK" || msg.includes("BLACK FLAG")) return "FLAG_BLACK";
  if (msg.includes("VIRTUAL SAFETY CAR END") || msg.includes("VSC END") || msg.includes("VSC ENDING") || /VSC.*(ENDING|WITHDRAWN|IN THIS LAP)/.test(msg)) return "VSC_END";
  if (category.includes("VIRTUALSAFETYCAR") && /(END|ENDING|WITHDRAWN|IN THIS LAP)/.test(msg)) return "VSC_END";
  if (msg.includes("VIRTUAL SAFETY CAR") || msg.includes("VSC") || category.includes("VIRTUALSAFETYCAR")) return "VSC";
  if ((msg.includes("SAFETY CAR") || category.includes("SAFETYCAR")) && /IN THIS LAP|ENDING|WITHDRAWN|END OF|RETURNING TO THE PIT/.test(msg)) return "SAFETY_CAR_END";
  if (msg.includes("SAFETY CAR") || msg.includes("SC DEPLOYED") || category.includes("SAFETYCAR")) return "SAFETY_CAR";
  if (/PENALTY|DRIVE THROUGH|STOP.?GO|TIME PENALTY|DISQUALIF/.test(msg)) return "PENALTY";
  if (/CRASH|COLLISION|SPUN|STOPPED|DEBRIS|TRACK LIMIT|INCIDENT|RETIRED/.test(msg)) return "INCIDENT";
  return "SESSION";
}
function eventSeconds(date, baseDate) {
  const n = (new Date(date).getTime() - new Date(baseDate).getTime()) / 1000;
  return Number.isFinite(n) ? n : null;
}
function addEvent(list, raw, type, sessionStart, extra={}) {
  const sec = eventSeconds(raw.date || raw.date_start, sessionStart);
  if (sec === null || sec < -5) return;
  const meta = EVENT_META[type] || EVENT_META.SESSION;
  const driver = raw.driver_number ?? extra.driver_number;
  list.push({
    id: type+"-"+(raw.date||raw.date_start||"") + "-" + (driver ?? "") + "-" + list.length,
    type, seconds: Math.max(0, sec), date:raw.date||raw.date_start, driver_number:driver,
    label:extra.label || meta.label,
    detail:extra.detail || raw.message || (driver ? driverName(driver) : ""),
    lap:raw.lap_number ?? null, tone:meta.tone, icon:meta.icon, color:meta.color, source:extra.source||"OpenF1"
  });
}
function isVisible(event) {
  const filter = $("eventFilter").value;
  const raceControlTypes = ["SAFETY_CAR","SAFETY_CAR_END","VSC","VSC_END","SESSION"];
  if (filter === "flags") return event.type.startsWith("FLAG_") || raceControlTypes.includes(event.type);
  if (filter === "other") return !event.type.startsWith("FLAG_") && !raceControlTypes.includes(event.type);
  return true;
}
function sessionStatus(session) {
  if (!session || session.is_cancelled) return "GEANNULEERD";
  const now = Date.now();
  const start = Date.parse(session.date_start || "");
  const end = Date.parse(session.date_end || session.date_start || "");
  if (Number.isFinite(end) && end <= now) return "AFGELOPEN";
  if (Number.isFinite(start) && start <= now && (!Number.isFinite(end) || end > now)) return "BEZIG";
  return "GEPLAND";
}
function sessionStatusIcon(session) {
  const status = sessionStatus(session);
  return status === "AFGELOPEN" ? "✓" : status === "BEZIG" ? "●" : status === "GEPLAN" ? "◷" : "!";
}
function updateCalendarStatus() {
  const el = $("calendarUpdated");
  if (!el) return;
  if (!state.calendarLastChecked) {
    el.textContent = "Automatische controle elke 15 minuten";
    return;
  }
  const time = new Date(state.calendarLastChecked).toLocaleTimeString("nl-NL", {hour:"2-digit",minute:"2-digit"});
  el.textContent = "Laatste controle " + time + " · controleert elke 15 min";
}
async function loadYears() {
  const select = $("yearSelect");
  const max = new Date().getFullYear();
  for (let y=max; y>=2023; y--) {
    const opt=document.createElement("option"); opt.value=y; opt.textContent=y;
    if(y===state.year) opt.selected=true; select.append(opt);
  }
  await loadMeetings(state.year);
  state.calendarLastChecked = Date.now();
  updateCalendarStatus();
  startCalendarAutoRefresh();
}
function startCalendarAutoRefresh() {
  if (state.calendarRefreshTimer) clearInterval(state.calendarRefreshTimer);
  state.calendarRefreshTimer = setInterval(() => {
    if (document.visibilityState === "visible") refreshCalendar(true);
  }, 15 * 60 * 1000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - state.calendarLastChecked > 5 * 60 * 1000) {
      refreshCalendar(true);
    }
  });
}
async function refreshCalendar(silent=false) {
  if (state.calendarRefreshing) return;
  state.calendarRefreshing = true;
  const button = $("refreshCalendarButton");
  if (button) { button.disabled = true; button.textContent = "⏳ Bijwerken…"; }
  const ok = await loadMeetings(state.year, {preserveSelection:true});
  state.calendarLastChecked = Date.now();
  updateCalendarStatus();
  state.calendarRefreshing = false;
  if (button) { button.disabled = false; button.textContent = "↻ Kalender verversen"; }
  if (ok && !silent) toast("F1-kalender bijgewerkt.");
  if (!ok && !silent) toast("Kalender kon niet worden bijgewerkt. Probeer het opnieuw.");
}
async function loadMeetings(year, options={}) {
  const previousMeetingKey = options.preserveSelection ? state.meeting?.meeting_key : null;
  const previousSessionKey = options.preserveSelection ? state.session?.session_key : null;
  state.year=Number(year); state.meeting=null; state.session=null; state.sessions=[];
  $("meetingSelect").disabled=true; $("sessionSelect").disabled=true;
  $("meetingSelect").innerHTML="<option>Kalender laden…</option>";
  $("sessionSelect").innerHTML="<option>Kies eerst een Grand Prix</option>";
  setStatus("Grand Prix-kalender ophalen…",true);
  try {
    const meetings=await api("meetings",{year});
    // Toon ook de volgende Grands Prix: toekomstige weekends mogen niet verdwijnen.
    state.meetings=meetings.filter(m=>!m.is_cancelled).sort((a,b)=>new Date(b.date_start)-new Date(a.date_start));
    $("meetingSelect").innerHTML='<option value="">Selecteer Grand Prix</option>'+state.meetings.map(m=>{
      const date = m.date_start ? new Date(m.date_start).toLocaleDateString("nl-NL",{day:"2-digit",month:"short"}) : "";
      return '<option value="'+m.meeting_key+'">'+escapeHtml(m.meeting_name)+' · '+escapeHtml(m.location||m.country_name||"")+(date?" · "+date:"")+'</option>';
    }).join("");
    $("meetingSelect").disabled=false;
    const previous = state.meetings.find(m=>String(m.meeting_key)===String(previousMeetingKey));
    const recent = state.meetings.find(m=>new Date(m.date_start).getTime()<=Date.now());
    const next = state.meetings.filter(m=>new Date(m.date_start).getTime()>Date.now()).sort((a,b)=>new Date(a.date_start)-new Date(b.date_start))[0];
    const preferred = previous || recent || next;
    if (preferred) {
      $("meetingSelect").value=String(preferred.meeting_key);
      await loadSessions(preferred.meeting_key,{preferredSessionKey:previousSessionKey});
    } else {
      setStatus("Geen Grand Prix-weekenden gevonden voor "+year);
    }
    return true;
  } catch(error) {
    $("meetingSelect").innerHTML='<option value="">Kalender niet bereikbaar</option>';
    setStatus("Fout: "+error.message);
    if (!options.preserveSelection) toast("Kalender laden is niet gelukt. Check je internetverbinding.");
    return false;
  }
}
async function loadSessions(meetingKey, options={}) {
  state.meeting=state.meetings.find(m=>String(m.meeting_key)===String(meetingKey))||null;
  state.session=null; $("sessionSelect").disabled=true; $("sessionSelect").innerHTML="<option>Sessies laden…</option>";
  if(!state.meeting){setStatus("Kies een Grand Prix");return;}
  setStatus("Sessies ophalen…",true);
  try {
    const sessions=await api("sessions",{meeting_key:meetingKey});
    state.sessions=sessions.filter(s=>!s.is_cancelled).sort((a,b)=>new Date(b.date_start)-new Date(a.date_start));
    $("sessionSelect").innerHTML='<option value="">Selecteer sessie</option>'+state.sessions.map(s=>{
      const date = s.date_start ? new Date(s.date_start).toLocaleDateString("nl-NL",{day:"2-digit",month:"short"}) : "";
      const status = sessionStatus(s);
      return '<option value="'+s.session_key+'">['+status+'] '+escapeHtml(s.session_name||s.session_type)+(date?" · "+date:"")+'</option>';
    }).join("");
    $("sessionSelect").disabled=false;
    const previous = state.sessions.find(s=>String(s.session_key)===String(options.preferredSessionKey));
    const completed = state.sessions.filter(s=>sessionStatus(s)==="AFGELOPEN");
    const completedRace = completed.find(s=>String(s.session_type||"").toLowerCase()==="race");
    const next = state.sessions.filter(s=>sessionStatus(s)!=="AFGELOPEN").sort((a,b)=>new Date(a.date_start)-new Date(b.date_start))[0];
    const preferred = previous || completedRace || completed[0] || next || state.sessions[0];
    if(preferred){$("sessionSelect").value=String(preferred.session_key);selectSession(preferred.session_key);}
    else setStatus("Nog geen sessies gepubliceerd voor dit weekend.");
  } catch(error) {
    $("sessionSelect").innerHTML='<option value="">Geen sessies gevonden</option>';
    setStatus("Sessies niet beschikbaar: "+error.message);
  }
}
function selectSession(key) {
  state.session=state.sessions.find(s=>String(s.session_key)===String(key))||null;
  if(!state.session){setStatus("Selecteer een sessie");return;}
  const status=sessionStatus(state.session);
  $("selectedRaceName").textContent=state.meeting?.meeting_name||"Grand Prix";
  $("selectedSessionName").textContent=state.session.session_name+" · "+state.year+" · "+(state.meeting?.location||"")+" · "+status.toLowerCase();
  if(status==="AFGELOPEN") setStatus("Sessie afgelopen · race-events kunnen worden geladen");
  else if(status==="BEZIG") setStatus("Sessie bezig · race-events komen beschikbaar na afloop");
  else setStatus("Sessie gepland · app toont de events zodra de sessie is afgelopen");
}
async function loadRaceEvents() {
  if(!state.session)return;
  if(sessionStatus(state.session)!=="AFGELOPEN"){toast("Deze sessie is nog niet afgelopen. De race-events zijn na afloop beschikbaar.");return;}
  setStatus("Racegegevens ophalen…",true);
  stopPlayer(true); state.events=[];state.drivers=new Map();state.results=[];state.resultsRevealed=false;
  const key=state.session.session_key;
  const endpoints=["drivers","race_control","session_result","laps"];
  const loaded={};
  try {
    for(let i=0;i<endpoints.length;i++){
      const endpoint=endpoints[i];
      try { loaded[endpoint]=await api(endpoint,{session_key:key}); }
      catch(err){ loaded[endpoint]=[]; console.warn("OpenF1 "+endpoint+":",err.message); }
      if(i<endpoints.length-1) await wait(360);
      setStatus("Racegegevens ophalen… "+(i+1)+"/"+endpoints.length,true);
    }
    (loaded.drivers||[]).forEach(d=>state.drivers.set(Number(d.driver_number),d));
    const events=[], start=state.session.date_start;
    (loaded.race_control||[]).forEach(item=>addEvent(events,item,raceControlType(item),start,{detail:item.message||item.flag||"",source:"Race Control"}));
    const laps=loaded.laps||[];
    const fastest=laps.filter(l=>Number.isFinite(Number(l.lap_duration)) && l.lap_duration>0).sort((a,b)=>a.lap_duration-b.lap_duration)[0];
    if(fastest)addEvent(events,{...fastest,date:fastest.date_start},"FASTEST_LAP",start,{detail:driverName(fastest.driver_number)+" · "+Number(fastest.lap_duration).toFixed(3)+"s · ronde "+fastest.lap_number,source:"Laps"});
    state.events=events.sort((a,b)=>a.seconds-b.seconds);
    state.results=(loaded.session_result||[]).sort((a,b)=>a.position-b.position);
    renderWinnerTestOptions();
    const last=state.events.at(-1)?.seconds||0;
    const sessionEnd=new Date(state.session.date_end||start).getTime();
    const sessionLength=(sessionEnd-new Date(start).getTime())/1000;
    if(state.results.length && !state.events.some(event=>event.type==="FLAG_CHEQUERED")){
      const finishAt=Math.max(last+1,Number.isFinite(sessionLength)?sessionLength-5:last+1);
      addEvent(events,{date:new Date(new Date(start).getTime()+finishAt*1000).toISOString(),message:"WINNAAR BEKEND"}, "FLAG_CHEQUERED",start,{detail:"Officiële uitslag geladen",source:"Session Result"});
      state.events=events.sort((a,b)=>a.seconds-b.seconds);
    }
    state.duration=Math.max(last+90,Number.isFinite(sessionLength)?sessionLength:0,1800);
    renderStats();renderEvents();renderResults();configurePlayer();
    const missing=endpoints.filter(e=>!loaded[e]?.length);
    setStatus(state.events.length+" events klaar"+(missing.length?" · niet beschikbaar: "+missing.join(", "):""));
    if(!state.events.length)toast("Geen eventdata gevonden voor deze sessie.");
    else toast(state.events.length+" race-events geladen.");
  } catch(error){setStatus("Laden mislukt: "+error.message);toast("De racegegevens konden niet worden geladen.");}
  $("loadRaceButton").disabled=false;
}
function renderStats(){
  $("statEvents").textContent=state.events.length;
  $("statFlags").textContent=state.events.filter(e=>e.type.startsWith("FLAG_")||["SAFETY_CAR","SAFETY_CAR_END","VSC","VSC_END"].includes(e.type)).length;
}
function renderEvents(){
  const list=$("eventsList"), items=state.events.filter(isVisible);
  if(!items.length){list.innerHTML='<div class="empty-state"><span class="empty-icon">⌁</span><strong>Geen events in deze weergave</strong><p>Kies een andere filter of laad een andere sessie.</p></div>';return;}
  list.innerHTML=items.map(e=>'<div class="event-row" data-event-id="'+escapeHtml(e.id)+'"><span class="event-time">'+formatClock(e.seconds)+'</span><span class="event-icon '+e.tone+'">'+e.icon+'</span><span class="event-copy"><strong>'+escapeHtml(e.label)+'</strong><span>'+escapeHtml(e.detail||"Race Control")+'</span></span><span class="lap-tag">'+(e.lap?"L"+e.lap:"")+'</span></div>').join("");
  list.querySelectorAll(".event-row").forEach(el=>el.addEventListener("click",()=>{const event=state.events.find(e=>e.id===el.dataset.eventId);if(event)seek(event.seconds);}));
}
function renderResults(){
  const box=$("resultsPanel");
  box.querySelector(".podium-empty")?.remove();
  box.querySelector(".podium-list")?.remove();
  box.querySelector(".results-reveal-row")?.remove();
  if(!state.results.length){
    box.insertAdjacentHTML("beforeend",'<div class="podium-empty">Uitslag nog niet gepubliceerd in de databron.</div>');
    return;
  }
  const top=state.results.filter(r=>Number(r.position)<=3);
  const podium=top.map((r,i)=>'<div class="podium-row"><span class="podium-place">'+(r.position||i+1)+'</span><div><strong>'+escapeHtml(driverName(r.driver_number))+'</strong><small>'+escapeHtml(driverTeam(r.driver_number))+'</small></div></div>').join("");
  box.insertAdjacentHTML("beforeend",
    '<div class="results-reveal-row"><span class="results-spoiler-note">'+(state.resultsRevealed?"Uitslag onthuld":"Spoiler verborgen")+'</span><button type="button" class="button button-secondary results-reveal-button" id="revealResultsButton">'+(state.resultsRevealed?"Verberg uitslag":"Onthul uitslag")+'</button></div>'+
    '<div class="podium-list'+(state.resultsRevealed?"":" results-blurred")+'" aria-label="Race-uitslag">'+podium+'</div>');
  $("revealResultsButton").addEventListener("click",()=>{
    state.resultsRevealed=!state.resultsRevealed;
    renderResults();
  });
}
function configurePlayer(){
  $("timelineSlider").disabled=false;$("timelineSlider").max=String(Math.ceil(state.duration));$("timelineSlider").value="0";
  $("timelineEnd").textContent=formatClock(state.duration);$("timelineStart").textContent="00:00";
  $("playButton").disabled=false;$("pauseButton").disabled=false;$("resetButton").disabled=false;$("lightsOutButton").disabled=false;
  $("playerMode").textContent="KLAAR VOOR REPLAY";
  state.current=0;state.fired.clear();updateClock();
}
function updateClock(){
  $("clockDisplay").textContent=formatClock(state.current);
  $("timelineSlider").value=String(Math.min(state.duration,state.current));
}
function currentElapsed(){return state.playing?(Date.now()-state.anchor)/1000:state.pausedAt;}
function startPlayer(){
  if(!state.session||!state.events.length){toast("Laad eerst een race met events.");return;}
  state.anchor=Date.now()-state.current*1000;state.pausedAt=state.current;state.playing=true;
  state.fired=new Set(state.events.filter(e=>e.seconds<=state.current+state.offset).map(e=>e.id));
  $("playerMode").textContent="SYNCHRONISEERT";$("playButton").textContent="▶ Verder";
  if(state.timer)clearInterval(state.timer);
  state.timer=setInterval(tick,100);
  toast("Synchronisatie gestart. Veel kijkplezier!");
}
function pausePlayer(){
  if(!state.playing)return;
  state.pausedAt=currentElapsed();state.current=state.pausedAt;state.playing=false;
  clearInterval(state.timer);state.timer=null;$("playerMode").textContent="GEPAUZEERD";$("playButton").textContent="▶ Verder";updateClock();
}
function stopPlayer(reset=false){
  state.playing=false;clearInterval(state.timer);state.timer=null;
  if(reset){state.current=0;state.pausedAt=0;state.fired.clear();$("playerMode").textContent="WACHT OP RACE";$("playButton").textContent="▶ Start synchronisatie";updateClock();}
  returnHueToStandby();
}
function tick(){
  state.current=currentElapsed();
  const adjusted=state.current+state.offset;
  state.events.forEach(event=>{
    if(event.seconds<=adjusted&&!state.fired.has(event.id)){
      state.fired.add(event.id);triggerEvent(event);
    }
  });
  updateClock();
  if(state.current>=state.duration){state.playing=false;clearInterval(state.timer);state.timer=null;$("playerMode").textContent="REPLAY VOLTOOID";$("playButton").textContent="▶ Verder";returnHueToStandby();toast("De sessie is afgelopen. De lampen gaan terug naar stand-by.");}
}
function seek(seconds){
  const wasPlaying=state.playing;if(wasPlaying)pausePlayer();
  state.current=Math.max(0,Math.min(state.duration,seconds));state.pausedAt=state.current;
  state.fired=new Set(state.events.filter(e=>e.seconds<=state.current+state.offset).map(e=>e.id));
  updateClock();$("playerMode").textContent="POSITIE GEKOZEN";
  if(wasPlaying)startPlayer();
}
function triggerEvent(event){
  if(event.type==="FLAG_CHEQUERED") showWinnerPreview(event);
  else if(event.type==="SAFETY_CAR"){
    $("previewName").textContent="SAFETY CAR · ZWAAILICHT";
    $("previewCaption").textContent="Links twee snelle flitsen, daarna rechts twee snelle flitsen.";
    state.hueEffectPromise=sendSafetyCarBeacon(true);
  }
  else {
    const previewType=event.type==="FLAG_GREEN"?"GREEN":event.type==="FLAG_YELLOW"||event.type==="FLAG_DOUBLE_YELLOW"?"YELLOW":event.type==="FLAG_RED"?"RED":event.type==="FLAG_CHEQUERED"?"CHEQUERED":event.type==="FLAG_GREEN_YELLOW"?"GREEN_YELLOW":event.type==="FLAG_DOUBLE_YELLOW"?"YELLOW":event.type==="FLAG_BLUE"?"BLUE":event.type==="SAFETY_CAR"||event.type==="VSC"?"YELLOW":event.type==="PENALTY"||event.type==="INCIDENT"?"RED":event.type==="VSC_END"||event.type==="SAFETY_CAR_END"?"GREEN":null;
    if(previewType && state.effects[previewType]?.enabled) showPreview(previewType,event.label+" · "+formatClock(event.seconds),false,false,true);
    else $("previewCaption").textContent=event.label+" · Effect uitgeschakeld of nog geen Hue-koppeling.";
  }
  toast(event.label+": "+(event.detail||"Race Control"));
}
async function sendWinnerCelebration(colors,returnToStandby=true){
  if(state.hueRestoring)return false;
  const effectToken=++state.hueEffectToken;
  const ids=getTargetHueLightIds();
  if(!ids.length){toast("Selecteer eerst de tv-kamer en keuken bij Hue om de winnaarsviering door beide kamers te laten gaan.");return false;}
  const pin=await getHuePin();
  if(!pin)return false;
  try{
    await captureHueOriginalStates(ids,pin);
    const frames=Math.min(24,Math.max(12,ids.length*2));
    for(let frame=0;frame<frames;frame++){
      if(effectToken!==state.hueEffectToken)return false;
      const shift=frame%ids.length;
      const frameColors=ids.map((id,index)=>({id,color:colors[((index-shift)%colors.length+colors.length)%colors.length]}));
      const offIds=frameColors.filter(item=>isBlackWinnerColor(item.color)).map(item=>item.id);
      const litColors=frameColors.filter(item=>!isBlackWinnerColor(item.color))
        .map(item=>({id:item.id,color:hexToHueXY(item.color)}));
      await Promise.all([
        offIds.length?postHueCommand(pin,{lightIds:offIds,on:false}):Promise.resolve(),
        litColors.length?postHueCommand(pin,{lightIds:litColors.map(item=>item.id),lightColors:litColors,on:true,brightness:95}):Promise.resolve()
      ]);
      if(effectToken!==state.hueEffectToken)return false;
      await wait(180);
    }
    if(effectToken!==state.hueEffectToken)return false;
    const finalColors=ids.map((id,index)=>({id,color:colors[(index+frames)%colors.length]}));
    const finalOffIds=finalColors.filter(item=>isBlackWinnerColor(item.color)).map(item=>item.id);
    const finalLitColors=finalColors.filter(item=>!isBlackWinnerColor(item.color))
      .map(item=>({id:item.id,color:hexToHueXY(item.color)}));
    await Promise.all([
      finalOffIds.length?postHueCommand(pin,{lightIds:finalOffIds,on:false}):Promise.resolve(),
      finalLitColors.length?postHueCommand(pin,{lightIds:finalLitColors.map(item=>item.id),lightColors:finalLitColors,on:true,brightness:88}):Promise.resolve()
    ]);
    if(effectToken!==state.hueEffectToken)return false;
    if(returnToStandby&&state.standby){
      await applyStandbyToIds(pin,ids);
      $("playerMode").textContent=state.playing?"SYNCHRONISEERT":"STAND-BY";
    }
    if(returnToStandby)toast("Winnaarsfeest door "+ids.length+" Hue-lampen uitgevoerd · terug naar stand-by.");
    return true;
  }catch(error){toast(error.message||"Winnaarsfeest via Hue mislukt.");return false;}
}
async function playWinnerCelebrations(winners){
  const celebrations=winners.map(result=>{
    const driver=state.drivers.get(Number(result.driver_number));
    return driver?{result,driver,info:winnerPaletteInfo(driver,state.winnerEffectMode)}:null;
  });
  if(celebrations.some(item=>!item)){
    toast("Niet alle P1-coureurs zijn herkenbaar in de deelnemersgegevens; winnaarsviering overgeslagen.");
    return;
  }
  const first=celebrations[0];
  previewWinnerColors("WINNAARSVIERING",first.info.palette,
    celebrations.length>1
      ?"Gedeelde eerste plaats. De kleurensets worden één voor één afgespeeld. Namen verschijnen pas na de volledige viering."
      :"Winnaarskleuren worden afgespeeld. De naam verschijnt pas nadat het effect klaar is.");
  for(let i=0;i<celebrations.length;i++){
    const item=celebrations[i];
    const succeeded=await sendWinnerCelebration(item.info.palette,i===celebrations.length-1);
    if(!succeeded)return;
  }
  const names=celebrations.map(item=>driverName(item.result.driver_number));
  const last=celebrations[celebrations.length-1];
  const label=last.info.mode==="team"?"Teamkleuren":"Landkleuren";
  const descriptions=celebrations.map(item=>item.info.name+(item.info.known?"":" (kleurset niet exact herkend)"));
  previewWinnerColors(
    (names.length>1?"WINNAARS · ":"WINNAAR · ")+names.join(" & "),
    last.info.palette,
    label+": "+descriptions.join(" → ")+" · alle P1-effecten zijn afgespeeld."
  );
}
function showWinnerPreview(event){
  const winners=state.results.filter(result=>Number(result.position)===1);
  if(!winners.length){
    previewWinnerColors("WINNAAR NIET BEKEND",["#E10600","#FFFFFF","#111111"],
      "De databron heeft nog geen officiële P1-uitslag teruggegeven. Er wordt geen winnaarskleur afgespeeld.");
    toast("Geen P1-classificatie gevonden; winnaarseffect overgeslagen.");
    return;
  }
  if(!state.playing)return;
  state.hueEffectPromise=playWinnerCelebrations(winners);
}
function renderEffectSettings(){
  const root=$("effectList");if(!root)return;
  const items=[["GREEN","Groene vlag","3× groen knipperen"],["YELLOW","Gele vlag","3× geel knipperen"],["RED","Rode vlag","3× rood knipperen"],["GREEN_YELLOW","Groen / geel","Afwisselend 3×"],["CHEQUERED","Finishvlag","Geblokt zwart / wit"],["BLUE","Blauwe vlag","Blauw pulse-effect"]];
  const byKey=new Map(items.map(item=>[item[0],item]));
  const order=[...state.effectOrder.filter(key=>byKey.has(key)),...items.map(item=>item[0]).filter(key=>!state.effectOrder.includes(key))];state.effectOrder=order;
  root.innerHTML=order.map(key=>{
    const [unused,label,desc]=byKey.get(key);const setting=state.effects[key]||{enabled:true,colors:["#31dc86"],lightOrder:[]};
    const selected=Array.isArray(setting.lightOrder)?setting.lightOrder:getTargetHueLightIds();
    const available=state.hueLights||[];const chosen=selected.filter(id=>available.some(light=>light.id===id));
    const lampRows=available.map(light=>{const checked=chosen.includes(light.id);const position=chosen.indexOf(light.id);
      return '<div class="effect-lamp-row"><label><input type="checkbox" data-effect-light="'+key+'" data-light-id="'+escapeHtml(light.id)+'" '+(checked?"checked":"")+'><span class="device-bulb">●</span><span>'+escapeHtml(light.name)+'</span></label><div class="effect-order"><button type="button" data-lamp-up="'+key+'" data-light-id="'+escapeHtml(light.id)+'" '+(!checked||position<=0?"disabled":"")+'>↑</button><button type="button" data-lamp-down="'+key+'" data-light-id="'+escapeHtml(light.id)+'" '+(!checked||position<0||position===chosen.length-1?"disabled":"")+'>↓</button></div></div>';
    }).join("");
    const colorInputs=(setting.colors||["#31dc86"]).map((color,index)=>'<label>Kleur '+(index+1)+'<input type="color" data-effect-color="'+key+'" data-color-index="'+index+'" value="'+color+'"></label>').join("");
    return '<details class="effect-accordion" data-effect-card="'+key+'"><summary><span class="effect-swatch '+key.toLowerCase()+'"></span><span class="effect-summary-copy"><b>'+label+'</b><small>'+desc+'</small></span><span class="effect-summary-state">'+(setting.enabled?"Aan":"Uit")+'</span><span class="effect-chevron">＋</span></summary><div class="effect-detail"><div class="effect-detail-top"><label class="mini-switch"><input type="checkbox" data-effect-enabled="'+key+'" '+(setting.enabled?"checked":"")+'><span></span></label><span>Effect inschakelen</span></div><label class="effect-simultaneous-option"><input type="checkbox" data-effect-simultaneous="'+key+'" '+(setting.simultaneous?"checked":"")+'><span><b>Alle lampen tegelijk</b><small>Negeer de lampvolgorde en stuur het effect in één keer naar alle gekozen lampen.</small></span></label><div class="effect-colors">'+colorInputs+'</div><div class="effect-lamp-editor"><b>Volgorde van de lampen</b><small>Vink de lampen aan die bij dit effect horen en zet ze met ↑ en ↓ in jouw volgorde.</small>'+(available.length?lampRows:'<div class="device-empty">Laad eerst je Hue-lampen om ze hier te kiezen.</div>')+'</div><button data-preview="'+key+'" class="button button-secondary effect-test-button" type="button">▶ Test dit effect</button></div></details>';
  }).join("");
  root.querySelectorAll("[data-effect-enabled]").forEach(input=>input.addEventListener("change",()=>{const key=input.dataset.effectEnabled;state.effects[key].enabled=input.checked;saveEffects();const status=input.closest(".effect-accordion")?.querySelector(".effect-summary-state");if(status)status.textContent=input.checked?"Aan":"Uit";}));
  root.querySelectorAll("[data-effect-simultaneous]").forEach(input=>input.addEventListener("change",()=>{const key=input.dataset.effectSimultaneous;state.effects[key].simultaneous=input.checked;saveEffects();}));
  root.querySelectorAll("[data-effect-color]").forEach(input=>input.addEventListener("input",()=>{const key=input.dataset.effectColor,index=Number(input.dataset.colorIndex);state.effects[key].colors[index]=input.value;saveEffects();}));
  root.querySelectorAll("[data-effect-light]").forEach(input=>input.addEventListener("change",()=>{const key=input.dataset.effectLight,id=input.dataset.lightId,setting=state.effects[key];if(!Array.isArray(setting.lightOrder))setting.lightOrder=getTargetHueLightIds();if(input.checked){if(!setting.lightOrder.includes(id))setting.lightOrder.push(id);}else setting.lightOrder=setting.lightOrder.filter(item=>item!==id);saveEffects();renderEffectSettings();const card=root.querySelector('[data-effect-card="'+key+'"]');if(card)card.open=true;}));
  root.querySelectorAll("[data-lamp-up],[data-lamp-down]").forEach(button=>button.addEventListener("click",()=>{const key=button.dataset.lampUp||button.dataset.lampDown,id=button.dataset.lightId,setting=state.effects[key];if(!Array.isArray(setting.lightOrder))setting.lightOrder=getTargetHueLightIds();if(!setting.lightOrder.length)setting.lightOrder=getTargetHueLightIds();const from=setting.lightOrder.indexOf(id),to=button.hasAttribute("data-lamp-up")?from-1:from+1;if(from<0||to<0||to>=setting.lightOrder.length)return;[setting.lightOrder[from],setting.lightOrder[to]]=[setting.lightOrder[to],setting.lightOrder[from]];saveEffects();renderEffectSettings();const card=root.querySelector('[data-effect-card="'+key+'"]');if(card)card.open=true;}));
  root.querySelectorAll("[data-preview]").forEach(button=>button.addEventListener("click",()=>showPreview(button.dataset.preview,"Handmatige effecttest",true,true)));
}
function saveEffects(){localStorage.setItem("fh_effects",JSON.stringify(state.effects));localStorage.setItem("fh_effect_order",JSON.stringify(state.effectOrder));}
function hexToHueXY(hex){
  const raw=hex.replace("#","");let rgb=[0,2,4].map(i=>parseInt(raw.slice(i,i+2),16)/255);
  rgb=rgb.map(v=>v<=0.04045?v/12.92:Math.pow((v+0.055)/1.055,2.4));
  const X=rgb[0]*0.664511+rgb[1]*0.154324+rgb[2]*0.162028;
  const Y=rgb[0]*0.283881+rgb[1]*0.668433+rgb[2]*0.047685;
  const Z=rgb[0]*0.000088+rgb[1]*0.072310+rgb[2]*0.986039;
  const sum=X+Y+Z;return sum?{x:X/sum,y:Y/sum}:{x:0.3127,y:0.329};
}
async function getHuePin() {
  let pin = localStorage.getItem("fh_hue_pin");
  if (!pin) {
    pin = prompt("Voer eenmalig je 6-cijferige Hue-toegangscode in:");
    if (!pin) return null;
    if (!/^\d{6}$/.test(pin)) { toast("De toegangscode moet uit precies 6 cijfers bestaan."); return null; }
    localStorage.setItem("fh_hue_pin", pin);
  }
  return pin;
}
function changeHuePin() {
  const nextPin = prompt("Voer je nieuwe 6-cijferige Hue-toegangscode in:");
  if (nextPin === null) return;
  if (!/^\d{6}$/.test(nextPin)) {
    toast("De toegangscode moet uit precies 6 cijfers bestaan.");
    return;
  }
  localStorage.setItem("fh_hue_pin", nextPin);
  toast("Toegangscode opgeslagen op dit apparaat.");
}
async function postHueCommand(pin, payload) {
  const response = await fetch("https://iimpesmlfjqerweuqmsj.supabase.co/functions/v1/hue-bridge-resources?resource=light", {
    method: "POST", headers: {"Content-Type":"application/json","Accept":"application/json"},
    body: JSON.stringify({pin, ...payload})
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || "Hue-commando mislukt");
  }
  return data;
}
function kelvinToHex(kelvin){
  const temp=Math.max(1000,Math.min(40000,Number(kelvin)||2700))/100;
  let r,g,b;
  if(temp<=66){r=255;g=99.4708025861*Math.log(temp)-161.1195681661;b=temp<=19?0:138.5177312231*Math.log(temp-10)-305.0447927307;}
  else{r=329.698727446*Math.pow(temp-60,-0.1332047592);g=288.1221695283*Math.pow(temp-60,-0.0755148492);b=255;}
  return "#"+[r,g,b].map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,"0")).join("");
}
function getStandbyHex(){
  return state.standbySettings.mode==="warm" ? kelvinToHex(state.standbySettings.kelvin) : state.standbySettings.color;
}
function saveStandbySettings(){
  localStorage.setItem("fh_standby_settings",JSON.stringify(state.standbySettings));
}
function renderStandbySettings(){
  const root=$("standbySettings");
  if(!root)return;
  const settings=state.standbySettings;
  root.innerHTML=
    '<div class="standby-mode-tabs"><button type="button" data-standby-mode="color" class="'+(settings.mode==="color"?"active":"")+'">Kleur</button><button type="button" data-standby-mode="warm" class="'+(settings.mode==="warm"?"active":"")+'">Warm white</button></div>'+
    '<div class="standby-wheel-panel" '+(settings.mode!=="color"?'hidden':'')+'><label>Eigen stand-bykleur <input id="standbyColorWheel" type="color" value="'+settings.color+'"></label><div class="standby-wheel-preview" id="standbyColorPreview" style="--standby-swatch:'+settings.color+'"></div></div>'+
    '<div class="standby-wheel-panel" '+(settings.mode!=="warm"?'hidden':'')+'><label>Warm white tint <input id="standbyWarmWheel" type="color" value="'+kelvinToHex(settings.kelvin)+'"></label><label>Warmte <b><span id="standbyKelvinValue">'+settings.kelvin+'</span> K</b><input id="standbyKelvin" type="range" min="2200" max="4000" step="100" value="'+settings.kelvin+'"></label><div class="standby-temp-presets"><button type="button" data-kelvin="2200">Extra warm</button><button type="button" data-kelvin="2700">Warm</button><button type="button" data-kelvin="3000">Zacht</button><button type="button" data-kelvin="4000">Neutraal</button></div><div class="standby-wheel-preview" id="standbyWarmPreview" style="--standby-swatch:'+kelvinToHex(settings.kelvin)+'"></div></div>'+
    '<label class="standby-brightness">Helderheid <b><span id="standbyBrightnessValue">'+settings.brightness+'</span>%</b><input id="standbyBrightness" type="range" min="1" max="100" value="'+settings.brightness+'"></label>'+
    '<small>De gekozen stand-bykleur wordt op alle geselecteerde lampen toegepast.</small>';
  root.querySelectorAll("[data-standby-mode]").forEach(button=>button.addEventListener("click",()=>{
    state.standbySettings.mode=button.dataset.standbyMode;saveStandbySettings();renderStandbySettings();showStandbyPreview(false);
  }));
  $("standbyColorWheel")?.addEventListener("input",event=>{
    state.standbySettings.color=event.target.value;saveStandbySettings();
    $("standbyColorPreview").style.setProperty("--standby-swatch",event.target.value);showStandbyPreview(false);
  });
  $("standbyKelvin")?.addEventListener("input",event=>{
    state.standbySettings.kelvin=Number(event.target.value);saveStandbySettings();
    $("standbyKelvinValue").textContent=event.target.value;
    const hex=kelvinToHex(event.target.value);$("standbyWarmPreview").style.setProperty("--standby-swatch",hex);
    $("standbyWarmWheel").value=hex;showStandbyPreview(false);
  });
  $("standbyWarmWheel")?.addEventListener("input",event=>{
    // A user-picked tint is stored as the custom colour; the Kelvin slider remains the standard warm-white control.
    state.standbySettings.mode="color";state.standbySettings.color=event.target.value;saveStandbySettings();renderStandbySettings();showStandbyPreview(false);
  });
  root.querySelectorAll("[data-kelvin]").forEach(button=>button.addEventListener("click",()=>{
    state.standbySettings.kelvin=Number(button.dataset.kelvin);state.standbySettings.mode="warm";saveStandbySettings();renderStandbySettings();showStandbyPreview(false);
  }));
  $("standbyBrightness")?.addEventListener("input",event=>{
    state.standbySettings.brightness=Number(event.target.value);$("standbyBrightnessValue").textContent=event.target.value;saveStandbySettings();showStandbyPreview(false);
  });
}
async function applyStandbyToIds(pin,ids){
  if(!ids.length)return;
  const color=hexToHueXY(getStandbyHex());
  await postHueCommand(pin,{lightIds:ids,lightColors:ids.map(id=>({id,color})),on:true,brightness:state.standbySettings.brightness});
}
function getTargetHueLightIds() {
  const selectedGroups = state.hueGroups.filter(group => state.selectedHueGroupKeys.has(group.kind + ":" + group.id));
  const groupIds = selectedGroups.flatMap(group => group.lightIds || []).filter(id => !state.excludedHueLights.has(id));
  return [...new Set(selectedGroups.length ? groupIds : [...state.selectedHueLights])];
}
function saveBeaconSequence(){
  localStorage.setItem("fh_beacon_sequence", JSON.stringify(state.beaconSequence));
}
function normalizeBeaconSequence(){
  const steps = Array.isArray(state.beaconSequence.steps) ? state.beaconSequence.steps.slice(0,9) : [];
  while(steps.length < 9) steps.push({lightId:"",color:"#FF9D00",effect:"flash"});
  state.beaconSequence.steps = steps.map(step => ({
    lightId: step.lightId || "",
    color: /^#[0-9a-f]{6}$/i.test(step.color || "") ? step.color : "#FF9D00",
    effect: ["flash","double","pulse","steady"].includes(step.effect) ? step.effect : "flash"
  }));
  state.beaconSequence.stepMs = Math.max(80, Math.min(1500, Number(state.beaconSequence.stepMs) || 180));
  state.beaconSequence.gapMs = Math.max(0, Math.min(1000, Number(state.beaconSequence.gapMs) || 70));
}
function renderSafetyCarPicker(){
  const root=$("safetyCarLightPicker");
  if(!root)return;
  normalizeBeaconSequence();
  if(!state.hueLights.length){
    root.innerHTML='<div class="device-empty">Laad eerst je Hue-lampen.</div>';
    return;
  }
  const options='<option value="">Kies een lamp…</option>'+state.hueLights.map(light=>'<option value="'+escapeHtml(light.id)+'">'+escapeHtml(light.name)+'</option>').join("");
  const steps=state.beaconSequence.steps;
  root.innerHTML =
    '<div class="beacon-editor-intro">Stel maximaal 9 verschillende lampen in. De controller speelt de volledige volgorde automatisch twee keer af.</div>'+
    '<div class="beacon-step-list">'+steps.map((step,index)=>
      '<div class="beacon-step" data-beacon-step="'+index+'">'+
        '<div class="beacon-step-head"><b>Stap '+(index+1)+'</b><div class="beacon-order">'+
          '<button type="button" data-beacon-up="'+index+'" aria-label="Stap omhoog" '+(index===0?'disabled':'')+'>↑</button>'+
          '<button type="button" data-beacon-down="'+index+'" aria-label="Stap omlaag" '+(index===8?'disabled':'')+'>↓</button></div></div>'+
        '<select data-beacon-light="'+index+'" aria-label="Lamp voor stap '+(index+1)+'">'+options+'</select>'+
        '<div class="beacon-step-options"><label>Kleur<input type="color" data-beacon-color="'+index+'" value="'+step.color+'"></label>'+
        '<label>Effect<select data-beacon-effect="'+index+'">'+
          '<option value="flash" '+(step.effect==="flash"?'selected':'')+'>Enkele flits</option>'+
          '<option value="double" '+(step.effect==="double"?'selected':'')+'>Dubbele flits</option>'+
          '<option value="pulse" '+(step.effect==="pulse"?'selected':'')+'>Pulseren</option>'+
          '<option value="steady" '+(step.effect==="steady"?'selected':'')+'>Continu aan</option>'+
        '</select></label></div></div>'
    ).join("")+'</div>'+
    '<div class="beacon-timing"><label>Actieve tijd <b><span id="beaconStepMsValue">'+state.beaconSequence.stepMs+'</span> ms</b><input type="range" min="80" max="1500" step="10" id="beaconStepMs" value="'+state.beaconSequence.stepMs+'"></label>'+
    '<label>Pauze tussen lampen <b><span id="beaconGapMsValue">'+state.beaconSequence.gapMs+'</span> ms</b><input type="range" min="0" max="1000" step="10" id="beaconGapMs" value="'+state.beaconSequence.gapMs+'"></label></div>'+
    '<small>De gekozen lampen gaan stap voor stap aan. Na stap 9 begint ronde 2 weer bij stap 1.</small>';
  steps.forEach((step,index)=>{
    const select=root.querySelector('[data-beacon-light="'+index+'"]');
    if(select)select.value=step.lightId;
  });
  root.querySelectorAll("[data-beacon-light]").forEach(el=>el.addEventListener("change",()=>{
    const index=Number(el.dataset.beaconLight);
    state.beaconSequence.steps[index].lightId=el.value;
    saveBeaconSequence();
  }));
  root.querySelectorAll("[data-beacon-color]").forEach(el=>el.addEventListener("input",()=>{
    state.beaconSequence.steps[Number(el.dataset.beaconColor)].color=el.value;
    saveBeaconSequence();
  }));
  root.querySelectorAll("[data-beacon-effect]").forEach(el=>el.addEventListener("change",()=>{
    state.beaconSequence.steps[Number(el.dataset.beaconEffect)].effect=el.value;
    saveBeaconSequence();
  }));
  root.querySelectorAll("[data-beacon-up],[data-beacon-down]").forEach(button=>button.addEventListener("click",()=>{
    const from=Number(button.dataset.beaconUp ?? button.dataset.beaconDown);
    const to=button.hasAttribute("data-beacon-up")?from-1:from+1;
    if(to<0||to>8)return;
    const steps=state.beaconSequence.steps;
    [steps[from],steps[to]]=[steps[to],steps[from]];
    saveBeaconSequence();
    renderSafetyCarPicker();
  }));
  const stepRange=$("beaconStepMs"), gapRange=$("beaconGapMs");
  stepRange?.addEventListener("input",()=>{
    state.beaconSequence.stepMs=Number(stepRange.value);
    $("beaconStepMsValue").textContent=stepRange.value;
    saveBeaconSequence();
  });
  gapRange?.addEventListener("input",()=>{
    state.beaconSequence.gapMs=Number(gapRange.value);
    $("beaconGapMsValue").textContent=gapRange.value;
    saveBeaconSequence();
  });
}
function previewSafetyCarEffect(){
  const bars=$("lightPreview").querySelectorAll("span");
  const colors=["#FF9D00","#FF9D00","#FF9D00","#FF9D00","#FF9D00"];
  bars.forEach((el,index)=>{
    el.style.background=colors[index%colors.length];
    el.style.opacity="1";
    el.style.animation="none";
    void el.offsetWidth;
    el.style.animation="safetyCarPreview .8s steps(2,end) 3";
    el.style.animationDelay=(index*110)+"ms";
  });
  $("previewName").textContent="SAFETY CAR · ZWAAILICHT";
  $("previewCaption").textContent="Jouw eigen volgorde van maximaal 9 lampen · twee volledige rondes."
  state.hueEffectPromise=sendSafetyCarBeacon(true);
}
async function sendSafetyCarBeacon(returnToStandby=true){
  normalizeBeaconSequence();
  const sequence=state.beaconSequence.steps;
  const chosen=sequence.map((step,index)=>({...step,index})).filter(step=>step.lightId);
  const ids=chosen.map(step=>step.lightId);
  if(!chosen.length){toast("Kies eerst lampen in de 9-stappen-editor.");return false;}
  if(new Set(ids).size!==ids.length){toast("Elke stap moet een andere lamp hebben. Kies dubbele lampen maar één keer.");return false;}
  const token=++state.hueEffectToken,pin=await getHuePin();
  if(!pin)return false;
  try{
    await captureHueOriginalStates(ids,pin);
    const flashOnce=async step=>{
      if(token!==state.hueEffectToken)return false;
      await postHueCommand(pin,{lightIds:[step.lightId],color:hexToHueXY(step.color),on:true,brightness:100});
      await wait(state.beaconSequence.stepMs);
      if(token!==state.hueEffectToken)return false;
      await postHueCommand(pin,{lightIds:[step.lightId],on:false});
      return token===state.hueEffectToken;
    };
    for(let round=0;round<2;round++){
      for(const step of chosen){
        if(token!==state.hueEffectToken)return false;
        if(step.effect==="steady"){
          await postHueCommand(pin,{lightIds:[step.lightId],color:hexToHueXY(step.color),on:true,brightness:100});
          await wait(state.beaconSequence.stepMs);
          await postHueCommand(pin,{lightIds:[step.lightId],on:false});
        }else if(step.effect==="double"){
          if(!await flashOnce(step))return false;
          await wait(Math.max(40,Math.round(state.beaconSequence.stepMs/3)));
          if(!await flashOnce(step))return false;
        }else if(step.effect==="pulse"){
          for(let pulse=0;pulse<3;pulse++){
            if(!await flashOnce(step))return false;
            if(pulse<2)await wait(Math.max(35,Math.round(state.beaconSequence.stepMs/4)));
          }
        }else if(!await flashOnce(step))return false;
        if(state.beaconSequence.gapMs)await wait(state.beaconSequence.gapMs);
      }
    }
    if(token!==state.hueEffectToken)return false;
    if(returnToStandby&&state.standby){
      const standbyIds=[...new Set([...getTargetHueLightIds(),...ids])];
      await applyStandbyToIds(pin,standbyIds);
      $("playerMode").textContent=state.playing?"SYNCHRONISEERT":"STAND-BY";
    }
    toast("Zwaailichtreeks 2× afgespeeld met "+chosen.length+" lamp(en).");
    return true;
  }catch(error){toast(error.message||"Zwaailichtreeks mislukt.");return false;}
}
function renderHueGroupLights(group, container) {
  const members = (group.lightIds || []).map(id => state.hueLights.find(light => light.id === id)).filter(Boolean);
  if (!members.length) { container.innerHTML = '<div class="device-empty">Geen apparaten in deze kamer of zone gevonden.</div>'; return; }
  container.innerHTML = members.map(light => {
    const excluded = state.excludedHueLights.has(light.id);
    const status = light.on === null ? "Status onbekend" : (light.on ? "Aan" : "Uit");
    const brightness = light.brightness == null ? "" : " · " + Math.round(light.brightness) + "%";
    return '<label class="hue-group-device' + (excluded ? ' is-excluded' : '') + '"><input type="checkbox" data-hue-member-id="' +
      escapeHtml(light.id) + '"' + (excluded ? "" : " checked") + '><span class="device-bulb">●</span><span><b>' +
      escapeHtml(light.name) + '</b><small>' + status + brightness + (excluded ? " · Niet meenemen" : " · Meedoen") + '</small></span></label>';
  }).join("");
  container.querySelectorAll("[data-hue-member-id]").forEach(input => input.addEventListener("change", () => {
    const id = input.dataset.hueMemberId;
    if (input.checked) state.excludedHueLights.delete(id); else state.excludedHueLights.add(id);
    localStorage.setItem("fh_hue_excluded_lights", JSON.stringify([...state.excludedHueLights]));
    renderHueGroupLights(group, container);
    toast(input.checked ? "Lamp doet weer mee." : "Lamp wordt overgeslagen.");
  }));
}
async function captureHueOriginalStates(ids, pin) {
  const snapshot = JSON.parse(localStorage.getItem("fh_hue_original_light_states") || "{}");
  const missing = ids.filter(id => !snapshot[id]);
  if (missing.length) {
    const lights = await fetchHueResource("light");
    for (const light of lights) {
      if (!missing.includes(light.id)) continue;
      snapshot[light.id] = {
        on: light.on,
        brightness: light.brightness,
        color: light.color,
        colorTemperature: light.colorTemperature
      };
    }
    const absent = missing.filter(id => !snapshot[id]);
    if (absent.length) throw new Error("De oorspronkelijke lampstanden konden niet voor alle lampen worden opgeslagen.");
    localStorage.setItem("fh_hue_original_light_states", JSON.stringify(snapshot));
  }
}
async function returnHueToStandby() {
  const activeEffect = state.hueEffectPromise;
  state.hueEffectToken++;
  if (activeEffect) {
    try { await activeEffect; } catch (_) {}
  }
  if (state.standby) {
    try {
      const ids = getTargetHueLightIds();
      if (!ids.length) return;
      const pin = await getHuePin();
      if (!pin) return;
      await applyStandbyToIds(pin,ids);
      $("playerMode").textContent = state.playing ? "SYNCHRONISEERT" : "STAND-BY";
    } catch (error) {
      toast("Stand-by herstellen lukte niet: " + (error.message || "onbekende fout"));
    }
    return;
  }
  await restoreHueOriginalStates();
}
async function restoreHueOriginalStates() {
  const snapshot = JSON.parse(localStorage.getItem("fh_hue_original_light_states") || "{}");
  const ids = Object.keys(snapshot);
  if (!ids.length || state.hueRestoring) return;
  state.hueRestoring = true;
  state.hueEffectToken++;
  try {
    if (state.hueEffectPromise) await state.hueEffectPromise;
    const pin = await getHuePin();
    if (!pin) return;
    const results = await Promise.all(ids.map(id =>
      postHueCommand(pin, {action:"restore", lightIds:[id], original:snapshot[id]})
    ));
    localStorage.removeItem("fh_hue_original_light_states");
    toast("Alle lampen staan weer op hun oorspronkelijke instellingen.");
  } catch (error) {
    toast("Herstellen is niet helemaal gelukt: " + (error.message || "onbekende fout") + ". De opgeslagen standen zijn bewaard; probeer Stop opnieuw.");
  } finally {
    state.hueRestoring = false;
  }
}
async function sendHueColors(colors, mode="pulse", returnToStandby=false, effectType=null){
  if (state.hueRestoring) return;
  const effectToken = ++state.hueEffectToken;
  const hasCustomOrder=effectType&&Array.isArray(state.effects[effectType]?.lightOrder);
  const configuredOrder=hasCustomOrder?state.effects[effectType].lightOrder:[];
  const validIds=new Set(state.hueLights.map(light=>light.id));
  const ids=hasCustomOrder?configuredOrder.filter(id=>validIds.has(id)):getTargetHueLightIds();
  if(!ids.length){toast("Kies eerst lampen voor dit effect of selecteer Hue-kamers/lampen.");return;}
  const pin = await getHuePin();
  if(!pin)return;
  try {
    await captureHueOriginalStates(ids, pin);
    const simultaneous=Boolean(state.effects[effectType]?.simultaneous);
    const sendAll = async (color, brightness, on=true) => {
      if(effectToken!==state.hueEffectToken)return;
      if(simultaneous){
        const payload={lightIds:ids,on};
        if(color)payload.color=hexToHueXY(color);
        if(on&&brightness!=null)payload.brightness=brightness;
        await postHueCommand(pin,payload);
        return;
      }
      for(const id of ids){
        if(effectToken!==state.hueEffectToken)return;
        const payload={lightIds:[id],on};
        if(color)payload.color=hexToHueXY(color);
        if(on&&brightness!=null)payload.brightness=brightness;
        await postHueCommand(pin,payload);
        if(ids.length>1)await wait(110);
      }
    };
    if(mode==="steady"){
      const lightColors = ids.map((id,index)=>({id, color:hexToHueXY(colors[index%colors.length])}));
      await postHueCommand(pin,{lightIds:ids, lightColors, on:true, brightness:state.standbySettings.brightness});
      toast("Eigen stand-bykleur toegepast op "+ids.length+" lamp(en).");
      return;
    }
    const pulses=colors.length>1?6:3;
    for(let pulse=0;pulse<pulses;pulse++){
      const flashColor = colors.length>1 ? colors[pulse%colors.length] : colors[0];
      if (effectToken !== state.hueEffectToken) return;
      await sendAll(flashColor,95,true);
      if (effectToken !== state.hueEffectToken) return;
      await wait(0.5);
      if (effectToken !== state.hueEffectToken) return;
      await sendAll(null,null,false);
      if (effectToken !== state.hueEffectToken) return;
      await wait(0.5);
    }
    if (effectToken !== state.hueEffectToken) return;
    await sendAll(colors[(pulses-1)%colors.length],65,true);
    if (effectToken !== state.hueEffectToken) return;
    if(state.standby){
      await applyStandbyToIds(pin,ids);
      $("playerMode").textContent=state.playing?"SYNCHRONISEERT":"STAND-BY";
      toast("Effect klaar · alle "+ids.length+" lamp(en) teruggezet naar jouw standbykleur.");
    }else if(returnToStandby){
      $("playerMode").textContent=state.playing?"SYNCHRONISEERT":"STAND-BY";
      toast("Effect klaar · stand-by staat uit.");
    }else{
      toast("Effect klaar op "+ids.length+" lamp(en).");
    }
  }catch(error){
    toast(error.message||"Hue-aansturing mislukt.");
  }
}
function showPreview(type,caption,force=false,physical=false,returnToStandby=state.playing){
  const setting=state.effects[type]||{enabled:true,colors:["#31dc86"]};
  if(!force&&!setting.enabled)return;
  const palette=setting.colors||["#31dc86"];
  $("lightPreview").querySelectorAll("span").forEach((el,index)=>{
    el.style.background=palette[index%palette.length];
    el.style.animation="none";
    void el.offsetWidth;
    el.style.animation="lightFlash .42s ease-in-out 3";
    el.style.animationDelay=(index*35)+"ms";
  });
  const previewName=type.replaceAll("_"," ");
  const previewCaption=(caption?caption+" · ":"")+"Preview op scherm en geselecteerde Hue-lampen.";
  $("previewName").textContent=previewName;
  $("previewCaption").textContent=previewCaption;
  localStorage.setItem("fh_last_preview",JSON.stringify({name:previewName,palette,caption:previewCaption}));
  if(physical || state.playing) state.hueEffectPromise = sendHueColors(palette,"pulse",returnToStandby,type);
}
function showStandbyPreview(physical=false){
  const color=getStandbyHex();
  $("lightPreview").querySelectorAll("span").forEach(el=>{
    el.style.background=color;
    el.style.animation="none";
  });
  $("previewName").textContent=state.standbySettings.mode==="warm"?"STANDBY · WARM WHITE":"STANDBY · EIGEN KLEUR";
  $("previewCaption").textContent="Eigen stand-bykleur · "+state.standbySettings.brightness+"% helderheid.";
  if(physical) state.hueEffectPromise = sendHueColors([color],"steady");
}
function updateOffset(value){
  state.offset=Number(value)||0;
  $("offsetValue").textContent=(state.offset>0?"+":"")+state.offset+"s";
  localStorage.setItem("fh_offset",String(state.offset));
}
$("hueLoadDevicesButton")?.addEventListener("click", loadHueDevices);
$("hueChangePinButton")?.addEventListener("click", changeHuePin);
$("yearSelect").addEventListener("change",e=>loadMeetings(e.target.value));
$("refreshCalendarButton").addEventListener("click",()=>refreshCalendar(false));
$("meetingSelect").addEventListener("change",e=>loadSessions(e.target.value));
$("sessionSelect").addEventListener("change",e=>selectSession(e.target.value));
$("loadRaceButton").addEventListener("click",loadRaceEvents);
$("safetyCarPreviewButton")?.addEventListener("click",previewSafetyCarEffect);
$("playButton").addEventListener("click",startPlayer);
$("pauseButton").addEventListener("click",pausePlayer);
$("resetButton").addEventListener("click",()=>stopPlayer(true));
$("lightsOutButton").addEventListener("click",()=>{seek(0);startPlayer();toast("Lights out-markering gezet. Dit is het startpunt van je replay.");});
$("timelineSlider").addEventListener("input",e=>seek(Number(e.target.value)));
$("eventFilter").addEventListener("change",renderEvents);
document.querySelectorAll("[data-offset]").forEach(b=>b.addEventListener("click",()=>updateOffset(state.offset+Number(b.dataset.offset))));
$("applyStandbyButton")?.addEventListener("click",()=>showStandbyPreview(true));
$("standbyToggle").checked=state.standby;
$("standbyToggle").addEventListener("change",e=>{state.standby=e.target.checked;localStorage.setItem("fh_standby",String(state.standby));state.standby?showStandbyPreview(true):restoreHueOriginalStates();});
$("winnerTeamModeButton")?.addEventListener("click",()=>setWinnerEffectMode("team"));
$("winnerCountryModeButton")?.addEventListener("click",()=>setWinnerEffectMode("country"));
$("winnerTestSelection")?.addEventListener("change",e=>{state.winnerTestSelection=e.target.value;});
$("testWinnerEffectButton")?.addEventListener("click",testWinnerEffect);
renderWinnerControls();
renderWinnerTestOptions();
renderEffectSettings();
renderStandbySettings();
$("standbyCustomizer")?.addEventListener("toggle",()=>{if($("standbyCustomizer").open)renderStandbySettings();});
if(!restoreLastPreview()&&state.standby)showStandbyPreview();
loadHueConnectionStatus();
$("hueConnectButton")?.addEventListener("click", () => {
  const button = $("hueConnectButton");
  if (button?.textContent?.toLowerCase().includes("opnieuw proberen")) {
    loadHueConnectionStatus();
    return;
  }
  const endpoint = "https://iimpesmlfjqerweuqmsj.supabase.co/functions/v1/hue-oauth-start";
  const authWindow = window.open(endpoint, "_blank");
  if (!authWindow) {
    window.location.assign(endpoint);
    return;
  }
  try { authWindow.opener = null; } catch (_) {}
  toast("De Philips Hue-inlog is geopend. Rond de toestemming af en ga daarna terug naar deze app.");
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) loadHueConnectionStatus();
});
$("themeButton").addEventListener("click",()=>document.body.classList.toggle("light"));
updateOffset(state.offset);
loadYears();
