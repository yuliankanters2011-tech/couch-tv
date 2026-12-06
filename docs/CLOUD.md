# Je eigen Couch TV-server (Cloudflare) en de app op je site

Deze fork heeft geen Couch TV Studio nodig. De site is de plek waar je alles doet:

- **de app** op <https://yuliankanters2011-tech.github.io/couch-tv/app/>: je eigen account, de ontwerper,
  het huishouden en het beheer van je tv's;
- **de server** in `cloud/`: een Cloudflare Worker met een D1-database, op je eigen gratis Cloudflare-account.
  Daar staan de accounts, de gekoppelde tv's, de ontwerpen, het huishouden en de foto's;
- **de tv-app** (`couch-tv-home.apk`): die leest bij het starten `server.json` van je site, weet daardoor
  welke server bij jou hoort, en koppelt zichzelf met een code die je op de site invoert.

Er gaat niets naar de oorspronkelijke Couch TV Studio. GitHub Pages zelf kan geen accounts of tv-gegevens
bewaren; daarom staat de server bij Cloudflare.

## Eenmalig instellen

Je doet dit één keer. Daarna gaat alles vanzelf als je iets naar `main` pusht.

1. **Zet GitHub Pages aan.** In de repository: Settings → Pages → Source: **GitHub Actions** → Save.
   Zonder deze stap faalt de workflow "Site" met de melding dat Pages niet aan staat.
2. **Maak een gratis Cloudflare-account** op <https://dash.cloudflare.com>.
3. **Maak een API-token.** In Cloudflare: My Profile → API Tokens → Create Token. Kies de sjabloon
   **Edit Cloudflare Workers** (die geeft onder meer Workers Scripts: Edit, Account Settings: Read en
   User Memberships: Read, wat Wrangler nodig heeft om je account te vinden) en voeg daar **D1 → Edit**
   aan toe. Laat de vervaltijd op "No expiration" en vul geen IP-adressen in.

   Bewaar het token goed; je ziet het maar één keer.
4. **Zet het token in de repository.** Settings → Secrets and variables → Actions → New repository secret.
   Naam: `CLOUDFLARE_API_TOKEN`, waarde: het token.
   Heeft het token toegang tot meer dan één Cloudflare-account, maak dan ook een variabele
   `CLOUDFLARE_ACCOUNT_ID` (het account-id staat rechtsboven in het Cloudflare-dashboard).
5. **Start de workflow "Cloud"** (Actions → Cloud → Run workflow). Die maakt de database `couch-tv-cloud`
   (in West-Europa) als die er nog niet is, maakt de tabellen, zet de Worker live, zet eenmalig de
   sleutel voor fotolinks (`PHOTO_SECRET`) en bewaart het adres van de server in `site/server.json`.
6. **De workflow "Site"** wordt daarna door "Cloud" gestart. Die zet de site en de app online.

Klaar. De app op <https://yuliankanters2011-tech.github.io/couch-tv/app/> zegt nu niet meer dat de server
nog niet gekoppeld is.

Elke latere push naar `main` die iets in `cloud/` verandert, zet de nieuwste Worker live. De workflow "Cloud"
handmatig starten kan altijd; er wordt niets dubbel gemaakt en de fotosleutel blijft bestaan.

## Gebruiken

### 1. Account maken

Open de app en maak een account met je e-mailadres en een wachtwoord. Het wachtwoord wordt in je browser
omgezet in een sleutel (PBKDF2, 600.000 rondes); de server bewaart alleen een hash van die sleutel en nooit
het wachtwoord zelf.

### 2. De tv koppelen

1. Zet de tv-app op de tv of tablet (`couch-tv-home.apk` uit de laatste release) en open hem.
2. Kies op het welkomstscherm **Link this TV to your account** (of in Designs → Link this TV to your account).
   De tv laat een code zien (`ABCD-EFGH`) en een QR-code naar de app.
3. Open de app op je telefoon of computer, log in, ga naar **TV's** en voer de code in.

De code is 15 minuten geldig. De tv bewaart daarna zijn eigen koppeling (een token dat alleen voor deze tv
geldt) in een afgeschermd bestand op de tv zelf. De pagina op de tv krijgt dat token nooit te zien; de server
bewaart alleen de SHA-256 ervan. Op de tv kun je de koppeling opzeggen (Unlink this TV from your account).

### 3. Ontwerpen

In de app, tab **Ontwerper**: kies een sjabloon (Avond, Ochtend, Strak, Leeg), sleep widgets op het raster,
stel ze in en bekijk het resultaat rechts in de voorvertoning. Daarna **Opslaan** en **Stuur naar de tv**.
De tv vraagt zelf of hij het ontwerp mag gebruiken en haalt het op bij de server.

De voorvertoning is de echte tv-pagina (`tv-home/web`), zodat je ziet wat je krijgt.

### 4. Huishouden

Tab **Huishouden**: de mensen in huis (maximaal 8, met foto en kleur), de plaats (voor het weer), het
gast-wifi en de fotoalbums. Dit gaat samen met een ontwerp naar de tv.

### 5. Tv's beheren

Tab **TV's**: per tv de naam, het ontwerp, wat er klaarstaat om verstuurd te worden, wat er al verstuurd is
(met terugnemen), en per tv of het huishouden en de foto's meegaan. Hier bepaal je ook de volgorde van de
apps op die tv en welke apps verborgen zijn.

De volgorde in de app is: **ontwerper → huishouden → tv's**.

## Wat staat waar

| Wat | Waar | Wie kan erbij |
|---|---|---|
| Site en app | GitHub Pages | iedereen (statische bestanden) |
| Accounts, sessies, tv's, ontwerpen, huishouden, foto's | D1-database `couch-tv-cloud` op je Cloudflare-account | alleen jij (het Cloudflare-account) en de app met een geldig token |
| Koppeling van een tv | op de tv zelf | de tv-app; de server kent alleen de hash |
| Adres van de server | `site/server.json` op de site | openbaar |

- De server stuurt geen gegevens door naar derden en de app laadt geen scripts van andere sites.
- Foto's worden getoond via een ondertekende link (HMAC met `PHOTO_SECRET`, 3 jaar geldig). De sleutel zelf
  verlaat de server nooit.
- Een account wissen (tab Account) verwijdert alles van dat account uit de database.

## De server in het kort

De Worker heet `couch-tv-cloud` en krijgt een adres als `https://couch-tv-cloud.<jouw-naam>.workers.dev`.
De app en de tv praten met de routes hieronder; alles wat met een account te maken heeft, vraagt een
`Authorization: Bearer`-token.

| Route | Wat het doet |
|---|---|
| `POST /v1/auth/signup`, `/login`, `/logout`, `GET /v1/me`, `POST /v1/password`, `DELETE /v1/account` | account en sessie |
| `GET /v1/account/tvs`, `POST /v1/account/tvs/link`, `PATCH`/`DELETE /v1/account/tvs/:id` | tv's koppelen en beheren |
| `POST /v1/account/tvs/:id/send` | een ontwerp (met huishouden en app-volgorde) naar een tv sturen |
| `/v1/account/designs`, `/v1/account/home`, `/v1/account/sends`, `/v1/account/photos`, `/v1/account/albums` | ontwerpen, huishouden, verzendingen, foto's |
| `POST /v1/tv/link/start`, `POST /v1/tv/link/poll` | de tv vraagt een koppelcode en kijkt of die is ingevoerd |
| `GET /v1/tv/inbox`, `GET /v1/tv/home`, `POST /v1/tv/leave`, `POST /v1/tv/report` | de tv haalt op wat er klaarstaat en de huishoudgegevens, zegt de koppeling op, stuurt zijn profiel |
| `POST /v1/designs/fetch` | de tv haalt een ontwerp op met een code |
| `GET /v1/health` | `{"ok":true,"photos":true}` |
| `GET /storage/v1/object/sign/tvd-photos/…` | één foto, met een ondertekende link |

Limieten in de server: 60 ontwerpen, 20 tv's, 10 albums, 60 foto's (JPEG, maximaal 300 kB), een ontwerp
maximaal 512 kB, een huishouden maximaal 600 kB. Sessies blijven 90 dagen geldig, koppelcodes 15 minuten,
verzendingen 30 dagen. Bij te veel pogingen (inloggen, codes aanvragen) antwoordt de server met "te snel".

Gratis Cloudflare-limieten (stand van december 2026): Workers 100.000 verzoeken per dag en 10 ms
processortijd per verzoek; D1 500 MB, 5 miljoen gelezen rijen en 100.000 geschreven rijen per dag.
Merk je dat de processortijd klem zit, dan is Workers Paid (ongeveer 5 dollar per maand) de oplossing.

## Lokaal proberen en testen

```bash
# de server, lokaal (http://127.0.0.1:8787)
cd cloud
cp .dev.vars.example .dev.vars                                      # eenmalig
npx wrangler d1 execute couch-tv-cloud --local --file=schema.sql    # eenmalig
npx wrangler dev --local

# de API-test (148 controles), met de server hierboven aan
node cloud/test/api.test.mjs

# de site en de app bouwen met die lokale server
scripts/build-site.sh _site http://127.0.0.1:8787
python3 -m http.server 8080 --directory _site     # open http://127.0.0.1:8080/app/
```

`scripts/build-site.sh` weigert een adres dat geen `https://…` is (alleen `http://127.0.0.1` mag, voor
lokale tests). Zonder argument gebruikt het `site/server.json`.

De browserproeven staan in `tests/`: `test_app_browser.mjs` (de app), `test_tv_link_browser.mjs` (koppelen
op de tv), `test_tv_apps_browser.mjs` (app-volgorde van het account op de tv),
`test_first_run_welcome_browser.mjs`, `test_designs_journey_browser.mjs` en `test_make_it_yours_browser.mjs`.
Ze hebben Playwright met Chromium nodig.

## De Setup-app (computer)

De Setup-app zet de tv-app op een tv. In deze fork koppelt de Setup-app zelf geen account meer en stuurt hij
niets naar Couch TV Studio: het koppelen doe je op de tv zelf (stap 2 hierboven). De knop in de Setup-app
wijst naar je eigen site.

## Als het niet werkt

| Wat je ziet | Wat het is | Wat je doet |
|---|---|---|
| De app zegt "De server is nog niet gekoppeld" | `site/server.json` is nog leeg | start de workflow "Cloud" |
| Workflow "Site" faalt met "GitHub Pages is not switched on" | Pages staat uit | Settings → Pages → Source: GitHub Actions → Save; start "Site" opnieuw |
| Workflow "Cloud" faalt met "There is no Cloudflare key" | het secret ontbreekt | maak `CLOUDFLARE_API_TOKEN` (stap 4) |
| "the account has no workers.dev name yet" | Cloudflare-account heeft nog geen Workers-naam | kies een naam in het dashboard onder Workers & Pages en start "Cloud" opnieuw |
| De tv zegt dat hij de server niet kan bereiken | `server.json` is leeg, of de Worker staat uit | controleer `https://…/couch-tv/server.json`; de tv kijkt bij de volgende start opnieuw |
| De koppelcode werkt niet meer | de code is ouder dan 15 minuten | vraag op de tv een nieuwe code aan |
| Foto's worden niet getoond | `PHOTO_SECRET` ontbreekt | start "Cloud" opnieuw; `/v1/health` moet `"photos":true` geven |
