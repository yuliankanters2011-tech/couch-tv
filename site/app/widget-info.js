// What the designer shows for each widget: its Dutch name, the sizes it comes in, and the options a
// person can set. The TV's own list of kinds and of allowed values is asked from the preview page
// (CouchDesign.wkinds(), wopts(), wstyle()), so this file only adds words and the kind of control.
(function (root) {
  "use strict";
  var NAMES = {
    clock: "Digitale klok", tallclock: "Lange klok", glassclock: "Glazen klok", analog: "Analoge klok", flipclock: "Flipklok",
    wordclock: "Tijd in woorden", solar: "Zonneklok", worldclock: "Wereldklokken", countdown: "Aftellen", date: "Datum", month: "Maand", timer: "Timer",
    weather: "Weer", bigtemp: "Grote temperatuur", hourly: "Weer per uur", week: "Weer deze week", rain: "Regen binnenkort", uv: "UV-index",
    sun: "Zonsopgang en -ondergang", moon: "Maan", air: "Luchtkwaliteit", surf: "Surfen",
    photo: "Foto", slideshow: "Diashow", mosaic: "Fotomozaïek", artframe: "Schilderijlijst", memory: "Op deze dag",
    keep: "Verder kijken", keeprow: "Verder kijken (rij)", upnext: "Hierna", picks: "Tips voor jou",
    app: "Eén app", folder: "Appmap", dock: "Dock", appgrid: "App-overzicht", games: "Games", tvsettings: "TV-instellingen", quick: "Snelknoppen",
    nowplaying: "Speelt nu", soundscape: "Achtergrondgeluid", speakers: "Speakers",
    aircon: "Airco", scenes: "Scènes", controls: "Bedieningspaneel", camera: "Camera", doorbell: "Deurbel", energy: "Zonne-energie", sensor: "Sensor",
    battery: "Batterijen", pool: "Zwembad",
    bins: "Afvalavond", people: "Mensen", agenda: "Agenda", note: "Familiebericht", list: "Lijstje", card: "Eigen kaart", wifi: "Gast-wifi",
    guide: "Huisgids", screentime: "Schermtijd", welcome: "Welkom",
    quote: "Citaat", word: "Woord van de dag", news: "Koppen", sports: "Sportuitslagen", stocks: "Beurs", commute: "Woon-werkverkeer",
    ask: "Vraag het AI", agent: "Van je AI", stack: "Slimme stapel"
  };
  var GROUPS = [
    ["Tijd", "clock tallclock glassclock analog flipclock wordclock solar worldclock countdown date month timer"],
    ["Weer", "weather bigtemp hourly week rain uv sun moon air surf"],
    ["Foto's", "photo slideshow mosaic artframe memory"],
    ["Kijken", "keep keeprow upnext picks"],
    ["Apps", "dock app folder appgrid games quick tvsettings"],
    ["Muziek", "nowplaying soundscape speakers"],
    ["Slim huis", "aircon scenes controls camera doorbell energy sensor battery pool"],
    ["Huishouden", "people agenda note list card wifi guide bins screentime welcome"],
    ["Woorden en cijfers", "quote word news sports stocks commute"],
    ["Slim", "ask agent stack"]
  ];
  // the sizes the TV's own editor offers, in half cells (36 across, 20 down)
  var SIZE_CELLS = { line: [8, 2], wline: [16, 2], tile: [4, 4], wtile: [8, 4], small: [8, 8], tall: [8, 12], medium: [16, 8], wide: [24, 8], large: [16, 12], xl: [24, 12], hero: [36, 14], full: [36, 20] };
  var SIZE_NAMES = { "8x2": "Regel", "16x2": "Brede regel", "4x4": "Tegel", "8x4": "Brede tegel", "8x8": "Klein", "8x12": "Hoog", "16x8": "Middel", "24x8": "Breed", "16x12": "Groot", "24x12": "Extra groot", "36x14": "Schermbreed", "36x20": "Volledig scherm" };
  // the sizes of each kind (the editor's list); the first one is what a new widget gets
  var SIZES = {
    clock: "medium small wtile tile wide xl hero full", tallclock: "medium small wtile tile wide xl hero full",
    glassclock: "medium small wtile wide xl hero", analog: "small tile large", flipclock: "medium wtile wide",
    wordclock: "medium small wtile large", solar: "medium small wtile", worldclock: "small medium wtile tile wide",
    countdown: "small wtile tile", date: "wtile small line wline tile", month: "small tile large", timer: "small wtile tile",
    weather: "small medium wtile tile", bigtemp: "small medium tile large", hourly: "medium small wtile wide",
    week: "medium small wtile tall large", rain: "medium small wtile", uv: "small wtile tile", sun: "small wtile tile",
    moon: "small wtile tile", air: "small wtile tile", surf: "medium small wtile",
    photo: "small medium wtile tile tall wide large xl hero full", slideshow: "small medium wtile tile tall wide large xl hero full",
    mosaic: "medium small large xl", artframe: "tall small large xl hero full", memory: "medium small wtile tile",
    keep: "medium small wtile tile", keeprow: "wide medium hero", upnext: "wide medium xl hero full", picks: "medium small wide",
    app: "small tile", folder: "small medium tile tall large", dock: "wide medium small", appgrid: "medium small large xl", games: "medium small wide",
    nowplaying: "medium small wtile tile large", soundscape: "wtile tile", speakers: "small wtile tall",
    aircon: "small medium wtile tile tall large", scenes: "small medium wtile tile", controls: "medium small wtile tile wide large",
    camera: "medium small wtile large", doorbell: "small medium wtile tile", energy: "medium small wtile tile wide", sensor: "small wtile tile",
    battery: "small medium wtile tile", pool: "medium small wtile tile wide large",
    bins: "small wtile tile", people: "wtile line wline", agenda: "medium small wtile tile tall large", note: "small wtile tile",
    list: "small wtile tall large", card: "small wtile", quote: "medium wtile small wide", word: "medium small wtile",
    news: "medium small wtile tall", sports: "medium small wtile tall", stocks: "small wtile tile tall", commute: "medium small wtile",
    welcome: "medium wline wtile wide", quick: "wtile line wline tile", wifi: "medium small wide", guide: "small wtile tall",
    screentime: "medium small wtile tile", ask: "medium small wtile wide large", agent: "medium small wtile wide",
    stack: "medium small large", tvsettings: "wtile tile"
  };
  // the dock is a bar: three heights, the width follows the box
  var DOCK_SIZES = { wide: [33, 3], medium: [24, 3], small: [16, 3] };

  var ZONES = ["Europe/Amsterdam", "Europe/Brussels", "Europe/London", "Europe/Paris", "Europe/Berlin", "Europe/Madrid", "Europe/Rome", "Europe/Lisbon",
    "Europe/Prague", "Europe/Warsaw", "Europe/Stockholm", "Europe/Oslo", "Europe/Helsinki", "Europe/Athens", "Europe/Istanbul", "Europe/Moscow",
    "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Toronto", "America/Sao_Paulo", "Africa/Cairo", "Africa/Lagos",
    "Africa/Johannesburg", "Asia/Dubai", "Asia/Kolkata", "Asia/Bangkok", "Asia/Singapore", "Asia/Hong_Kong", "Asia/Shanghai", "Asia/Tokyo", "Asia/Seoul",
    "Australia/Sydney", "Australia/Melbourne", "Australia/Brisbane", "Australia/Perth", "Pacific/Auckland", "UTC"];
  function sel(n, pairs) { return { t: "select", n: n, c: pairs }; }
  function num(n, lo, hi, extra) { var o = { t: "number", n: n, lo: lo, hi: hi }; if (extra) o.extra = extra; return o; }
  function bool(n) { return { t: "bool", n: n }; }
  function txt(n, max, ph) { return { t: "text", n: n, max: max || 60, ph: ph || "" }; }
  // every option a widget may carry, and the control it gets
  var OPTS = {
    label: txt("Naam", 40), text: txt("Tekst", 120), sub: txt("Onder de tekst", 80), kicker: txt("Boven de tekst", 60), caption: txt("Bijschrift", 60),
    format: sel("Tijdnotatie", [["auto", "Automatisch"], ["24h", "24 uur"], ["12h", "12 uur"]]),
    ampm: bool("Toon AM/PM"), seconds: bool("Toon seconden"), date: bool("Toon de datum"),
    numbers: bool("Toon cijfers"), precise: bool("Op de minuut"), dayline: bool("Toon de dag"), wstart: sel("Week begint op", [["mon", "Maandag"], ["sun", "Zondag"]]),
    align: sel("Uitlijning", [["left", "Links"], ["center", "Midden"], ["right", "Rechts"]]),
    show: sel("Toon", [["date", "Datum"], ["weather", "Weer"], ["both", "Datum en weer"]]),
    dfmt: sel("Datumnotatie", [["short", "Kort"], ["numeric", "Cijfers"], ["weekday", "Met weekdag"], ["day_month", "Dag en maand"], ["full", "Volledig"]]),
    cities: { t: "list", n: "Steden (tijdzones)", ph: "Europe/London, America/New_York", zones: true },
    zone: { t: "text", n: "Tijdzone", max: 40, ph: "Europe/Amsterdam", zones: true },
    month: num("Maand", 1, 12), day: num("Dag", 1, 31),
    unit: sel("Eenheid", [["sleeps", "Nachten slapen"], ["days", "Dagen"], ["weeks", "Weken"]]),
    icon: txt("Pictogram", 24, "bijv. gift"),
    apps: { t: "apps", n: "Apps" }, cols: num("Kolommen", 1, 6), names: bool("Toon namen"), more: bool("Toon Meer apps"),
    image: txt("Pad van de foto", 120, "backgrounds/foto.jpg"), fit: sel("Passend", [["cover", "Vullend"], ["contain", "Volledig"]]),
    seconds_each: num("Seconden per foto", 5, 600), count: num("Aantal", 1, 8, "auto"),
    mat: { t: "colour", n: "Kleur van de lijst" }, weekday: num("Weekdag (0 = zondag)", 0, 6), alt: bool("Wissel elke week"), anchor: num("Referentieweek", 0, 100000),
    lid_a: { t: "colour", n: "Kleur klep A" }, lid_b: { t: "colour", n: "Kleur klep B" }, bin_a: txt("Naam bak A", 20), bin_b: txt("Naam bak B", 20),
    quick: { t: "quick", n: "Snelknoppen" },
    scene: sel("Scène", [["night", "Nacht"], ["fog", "Mist"], ["golden", "Gouden uur"], ["dawn", "Dageraad"], ["water", "Water"]]),
    sound: sel("Geluid", [["rain", "Regen"], ["fire", "Vuur"], ["waves", "Golven"], ["brown", "Bruine ruis"]]),
    night: bool("Toon ook 's nachts"), place: bool("Toon de plaats"), hilo: bool("Toon hoog en laag"), sport: bool("Sportwedstrijden"),
    entity: txt("Home Assistant entiteit", 80, "climate.woonkamer"), controls: { t: "skip", n: "Knoppen (stel in op de TV)" },
    shows: num("Aantal programma's", 1, 5),
    feed: sel("Nieuwsbron", [["auto", "Automatisch"], ["abc", "ABC"], ["abc-justin", "ABC (Justin)", ], ["abc-sport", "ABC Sport"], ["abc-business", "ABC Business"],
      ["sbs", "SBS"], ["guardian", "The Guardian"], ["bbc", "BBC"], ["rnz", "RNZ"]]),
    year: num("Jaar", 2026, 2040, "every"), minutes: num("Minuten", 0, 240), hours: num("Uren", 1, 24, "auto"),
    shuffle: bool("Willekeurig"), price: bool("Toon koersen"),
    days: sel("Periode", [["today", "Vandaag"], ["two", "Twee dagen"], ["week", "Een week"]]),
    games: sel("Wedstrijden", [["all", "Alle"], ["live", "Live"], ["mine", "Mijn teams"]]),
    league: sel("Competitie", [["afl", "AFL"], ["nrl", "NRL"], ["aleague", "A-League"], ["epl", "Premier League"], ["nba", "NBA"], ["bbl", "Big Bash"], ["cricket", "Cricket"]]),
    team: txt("Team", 40, "zoals de sportdienst het schrijft"),
    mood: sel("Soort", [["all", "Alles"], ["calm", "Rustig"], ["go", "Actief"], ["home", "Thuis"]]),
    lang: sel("Taal", [["en", "Engels"], ["es", "Spaans"], ["fr", "Frans"], ["it", "Italiaans"], ["de", "Duits"], ["ja", "Japans"]]),
    meaning: bool("Toon de betekenis"), keep: sel("Antwoord bewaren", [["always", "Altijd"], ["hour", "Een uur"], ["day", "Een dag"], ["never", "Nooit"]]),
    who: bool("Toon de afzender"), tickers: { t: "list", n: "Symbolen", ph: "AAPL, MSFT, ^AXJO" },
    arrive_h: num("Aankomstuur", 0, 23), arrive_m: num("Aankomstminuut", 0, 59), buffer: num("Minuten speling", 0, 60), weekdays: bool("Alleen werkdagen"),
    switches: { t: "list", n: "Home Assistant schakelaars", ph: "light.woonkamer, switch.fan" }, cam: txt("Camera entiteit", 80, "camera.voordeur"),
    reading: txt("Sensor entiteit", 80, "sensor.luchtvochtigheid"), players: { t: "list", n: "Speakers", ph: "media_player.keuken" },
    via: sel("Gegevens van", [["ha", "Home Assistant"], ["connect10", "AstralPool Connect 10"]]),
    water: txt("Watertemperatuur", 80, "sensor.zwembad_temperatuur"), chlor: txt("Chloor", 80, "sensor.zwembad_chloor"),
    pump: txt("Pomp", 80, "switch.zwembad_pomp"), heater: txt("Verwarming", 80, "switch.zwembad_verwarming"), light: txt("Verlichting", 80, "light.zwembad"),
    others: bool("Toon andere kamers"), picture: bool("Toon het beeld"), now: bool("Toon het vermogen nu"), low: num("Rood onder (%)", 5, 50),
    times: bool("Toon in- en uitchecktijd"), byline: bool("Toon wie het schreef"), done: bool("Toon afgevinkte punten"), ago: bool("Toon hoe lang geleden"),
    range: sel("Bereik", [["day", "Dag"], ["week", "Week"]]), appcount: num("Aantal apps", 0, 8, "auto"),
    mix: sel("Van wie", [["all", "Iedereen"], ["others", "Anderen"], ["mine", "Mij"]]), buttons: bool("Toon knoppen"), cover: bool("Toon de albumhoes"),
    turn: sel("Wissel na", [[0, "Nooit"], [10, "10 seconden"], [20, "20 seconden"], [30, "30 seconden"], [60, "Een minuut"]]),
    degrees: sel("Temperatuur", [["auto", "Automatisch"], ["c", "Celsius"], ["f", "Fahrenheit"]]),
    hemi: sel("Halfrond", [["auto", "Automatisch"], ["south", "Zuidelijk"], ["north", "Noordelijk"]]),
    scale: sel("Schaal", [["auto", "Automatisch"], ["eu", "Europees"], ["us", "Amerikaans"]]),
    units: sel("Eenheden", [["auto", "Automatisch"], ["m", "Meter"], ["ft", "Voet"]]),
    wind: sel("Wind", [["auto", "Automatisch"], ["kmh", "km/u"], ["kn", "Knopen"], ["mph", "Mijl/u"]]),
    volume: num("Volume", 10, 100), hidepass: bool("Verberg het wachtwoord"),
    words: sel("Woorden", [["full", "TV-instellingen"], ["short", "Instellingen"], ["none", "Alleen het tandwiel"]]),
    rule: sel("Keert terug", [["date", "Vaste datum"], ["easter", "Pasen"], ["mothers_day", "Moederdag"], ["fathers_day", "Vaderdag (VS)"], ["fathers_day_june", "Vaderdag (juni)"]]),
    space: sel("Ruimte binnenin", [["snug", "Krap"], ["airy", "Ruim"]]),
    source: sel("Naam van de gast", [["typed", "Op de TV getypt"], ["calendar", "Uit de boekingsagenda"]])
  };
  // the quick buttons a Quick buttons widget can hold (the TV's own list, design.js QUICK_IDS)
  var QUICK = [["sleep", "Slaaptimer"], ["picture", "Beeld"], ["look", "Weergave"], ["soundscape", "Achtergrondgeluid"], ["screen_off", "Scherm uit"],
    ["headphones", "Koptelefoon"], ["input", "Ingang"], ["bluetooth", "Bluetooth"], ["network", "Netwerk"], ["tvsettings", "TV-instellingen"], ["screensaver", "Schermbeveiliging"]];

  var STYLE_NAMES = { panel: "Paneel", gradient: "Kleurverloop", ink: "Tekstkleur", font: "Lettertype", icons: "Pictogrammen", corners: "Hoeken", shadow: "Schaduw",
    show: "Tonen", texture: "Textuur", app_shape: "Vorm van apps", app_colour: "Kleur van apps", colour: "Kleur", accent: "Accentkleur", opacity: "Dichtheid",
    day_from: "Van", day_to: "Tot" };
  var STYLE_VALUES = {
    panel: { glass: "Glas", solid: "Vlak", colour: "Kleur", paper: "Papier", none: "Geen" },
    gradient: { off: "Uit", soft: "Zacht" },
    ink: { auto: "Automatisch", white: "Wit", ink: "Donker", accent: "Accentkleur", glass: "Glas", liquid: "Vloeibaar glas" },
    font: { inter: "Inter", antonio: "Antonio", rounded: "Afgerond", condensed: "Smal", jost: "Jost", serif: "Schreef", cormorant: "Cormorant", mono: "Monospace" },
    icons: { line: "Lijn", solid: "Vlak", duotone: "Twee tinten", tile: "Tegel", glass: "Glas", playful: "Speels", classic: "Klassiek" },
    corners: { square: "Recht", soft: "Zacht", round: "Rond", pill: "Pil" },
    shadow: { none: "Geen", soft: "Zacht", lifted: "Zwevend" },
    show: { always: "Altijd", live: "Alleen live", night: "Alleen 's nachts", day: "Alleen overdag" },
    texture: { none: "Geen", paper: "Papier", linen: "Linnen", grain: "Korrel" },
    app_shape: { circle: "Cirkel", square: "Vierkant", rounded: "Afgerond", words: "Woorden" },
    app_colour: { colour: "Kleur", mono: "Zwart-wit", own: "Eigen kleur" }
  };
  var LOOK_NAMES = { ink: "Tekst", sub: "Tekst (tweede kleur)", panel: "Paneel", rim: "Rand", solid: "Vlakke panelen", paper: "Papier", accent: "Accent", focus: "Selectie" };

  // the pictures a design may use as its background, when the build did not list them (app/backgrounds.js)
  var BACKGROUNDS = [
    { image: "backgrounds/scene-night.jpg", name: "Nacht" }, { image: "backgrounds/scene-golden.jpg", name: "Gouden uur" }, { image: "backgrounds/scene-fog.jpg", name: "Mist" },
    { image: "backgrounds/scene-dawn.jpg", name: "Dageraad" }, { image: "backgrounds/scene-water.jpg", name: "Water" }, { image: "backgrounds/loop-rain.jpg", name: "Regen op glas" },
    { image: "backgrounds/loop-fire.jpg", name: "Haardvuur" }, { image: "backgrounds/loop-ocean.jpg", name: "Oceaan" }, { image: "backgrounds/loop-clouds.jpg", name: "Wolken" },
    { image: "backgrounds/albury-storm.jpg", name: "Storm" }, { image: "backgrounds/aresquiers-beach.jpg", name: "Strand" }, { image: "backgrounds/grose-valley.jpg", name: "Vallei" },
    { image: "backgrounds/tessellated-pavement.jpg", name: "Mozaïek" }, { image: "backgrounds/vang-vieng-sunset.jpg", name: "Zonsondergang" }
  ];

  function sizesOf(kind) {
    if (kind === "dock") return Object.keys(DOCK_SIZES).map(function (k) { return { name: k, w: DOCK_SIZES[k][0], h: DOCK_SIZES[k][1] }; });
    return String(SIZES[kind] || "small medium").split(" ").map(function (k) {
      var c = SIZE_CELLS[k] || [8, 8];
      return { name: k, w: c[0], h: c[1] };
    });
  }
  function sizeName(w, h) { return SIZE_NAMES[w + "x" + h] || (w + " × " + h); }
  function nameOf(kind) { return NAMES[kind] || kind; }

  root.CouchWidgetInfo = {
    names: NAMES, groups: GROUPS, opts: OPTS, quick: QUICK, zones: ZONES, styleNames: STYLE_NAMES, styleValues: STYLE_VALUES, lookNames: LOOK_NAMES,
    backgrounds: BACKGROUNDS, sizesOf: sizesOf, sizeName: sizeName, nameOf: nameOf
  };
})(window);
