# MFC Lab

> **[English version (README.md)](README.md)** | **Wersja polska**

**Interaktywne laboratorium 3D pokazujące, jak ścieki zamieniają się w energię elektryczną — i dlaczego ten proces działa.**

MFC Lab to przeglądarkowe, lokalne laboratorium wirtualne dla mikrobiologicznych ogniw paliwowych (ang. *Microbial Fuel Cells*, MFC). Łączy interaktywną wizualizację naukową z przejrzystym, powtarzalnym i stopniowo walidowanym silnikiem symulacyjnym — przystępne dla ciekawych świata odbiorców (tryb edukacyjny) oraz rygorystyczne dla badaczy (tryb naukowy).

**Status (`2026-12-20`, produkcyjny HTTPS + utwardzenie poprawności, warsztat własnych anod i ulepszenia mobilne/narzędziowe):** Wdrożenie produkcyjne działa pod adresem **[`https://mfc-lab.roleplayingtech.com/`](https://mfc-lab.roleplayingtech.com/)** (statyczny Nginx HTTP/2, certyfikat Let's Encrypt TLS, HSTS, ścisłe CSP bez `unsafe-inline`, atomowe wydania i rollback w [`docs/OPERATIONS_DEPLOY.md`](docs/OPERATIONS_DEPLOY.md)). Historyczne zgłoszenia P0–P2 (`#1`–`#13`, `#15`–`#20`, `#22`, `#23`) są **zamknięte** (`#20`/`#22`/`#23` zamknięte `2026-12-14`). Na `main` zintegrowano pakiety z iteracji `2026-12-20`: `#35` (czystokopiowy harness `run-gates.mjs` dla dokładnego SHA), `#30`/`#31`/`#32`/`#36`/`#37`/`#38`/`#39`/`#40` (bariery rewizji workera, odzyskiwanie błędów krytycznych, atomowe parowanie sceny `{config, snapshot}`, niezmienna tożsamość kalibracji/danych/manifestów, prawdziwe podziały walidacyjne i zakres stosowalności), `#41`/`#42` (dynamiczna podziałka skali i pełny eksport CAD instancjonowanego osprzętu), `#45` (+ `#6` P1: lokalny warsztat własnych anod Air-Cathode z niezmiennymi rewizjami, statusami `measured`/`fitted`/`assumed`/`unknown` gdzie `unknown ≠ 0`, brakiem sprzężenia BET/prekursora z aktywnością, porównaniem z anodą wzorcową, walidowanym importem/eksportem JSON/CSV oraz jednolitym rezolwerem grubości i nadpisań), `#47`/`#48` (fail-closed skrypt bazowy wydajności i narzędzia wdrożeniowe dokładnego SHA w repozytorium) oraz `#29`/`#33` (pasek diagnostyki kompilacji/widoku, kompaktowy nagłówek mobilny i tabele wykresów) — przed finalną weryfikacją `run-gates.mjs` i publikacją. Jawnie **otwarte / niezweryfikowane sprzętowo lub eksperymentalnie**: `#25` testy na fizycznych urządzeniach iOS/Android i Safari/iOS WebGL, `#28` Firefox/Safari/WebKit i profilowanie na sprzętowym GPU, `#43`/`#44`/`#26`/`#27` zewnętrzne zbiory danych mokrych i badania mechanizmów (wbudowane presety pozostają **ilustracyjne**), `#34` tryb kinowy Pokazu, `#48` instalacja skryptów w `/usr/local/bin` z uprawnieniami root oraz odroczone **P3 (`#14`)**.

## Szybki start

```bash
npm ci                    # czysta instalacja z lockfile (Node ^22.12.0 || >=24.0.0, 0 podatności npm audit)
npm run dev               # lokalny serwer deweloperski (http://localhost:5173)
npm run verify            # tsc --noEmit + ESLint 10 + Vitest 5 (--maxWorkers=1) + testy harnessu + build Vite 7
npm run smoke:static      # weryfikacja statycznego serwowania i ścisłego CSP w Node HTTP (bez vite preview)
npm run test:e2e          # testy Playwright E2E (21 desktop + 5 emulowanych tablet/mobile)
npm run test:e2e:mobile   # wyłącznie emulowane E2E tablet/mobile (1024×768, 768×1024, 390×844, 360×740)
node scripts/run-gates.mjs   # pełny runner bramek jakości z logami w gate-logs/<UTC>/summary.md
npm run perf:baseline     # profilowanie GPU/SwiftShader, rozmiaru paczek i wycieków WebGL
```

Bramki jakości są wykonywane lokalnie (bez GitHub Actions). Runner domyślnie obejmuje desktop i cztery projekty mobile/tablet; flagi diagnostyczne `--skip-ci`, `--desktop-only` i `--grep` nie dopuszczają publikacji. Zobacz [plan kolejnej iteracji](docs/ROADMAP.md#next-iteration--2026-12-20) i [procedury wdrożeniowe](docs/OPERATIONS_DEPLOY.md).

## Zrealizowane możliwości i trzy tryby pracy

Otwierasz laboratorium bezpośrednio w przeglądarce, bez zakładania konta. Wszystkie trzy tryby (**Eksploracja** | **Badania** | **Pokaz / Showcase**) korzystają ze **wspólnego, czysto typowanego rdzenia `Float64` w Web Workerach oraz jednej sceny 3D/2D**:

1. **Układ dwupasmowy (Laboratorium na żywo + Eksperyment w czasie `v0.8.0`):**
   - **Pasmo 1 — Referencyjny stan rozwiniętego biofilmu na żywo:** każda zmiana parametrów natychmiast przelicza napięcie, gęstość prądu, gęstość mocy (`P/A_a`, `P/A_c`, `P/V`), chwilową wydajność kulombowską, krzywe polaryzacji, diagnostykę i geometrię 3D/2D bez klikania *Play*.
   - **Pasmo 2 — Opcjonalny eksperyment dynamiczny i powtarzalne protokoły (`v0.8.0`):** zamrożona migawka konfiguracji (`fresh`/`partial`/`mature`, `7/14/30/60 dni`), deterministyczny integrator RK4 dzielący kroki dokładnie na znacznikach interwencji (`< 1e-5` między `1×..43200×` i *seek*), zachowywanie przyszłych interwencji przy przewijaniu wstecz, rozróżnienie **Odtwórz protokół** vs **Reset (te same ustawienia)** oraz eksport/import protokołów JSON v0.8.
2. **Dedykowany tryb prezentacyjny (`Pokaz` / `?mode=showcase`):**
   - Leniwie ładowany pełnoekranowy tryb wystawowo-konferencyjny współdzielący ten sam kontekst WebGL `StudioScene` i silnik fizyczny: 6 dwujęzycznych rozdziałów (`PL`/`EN`), anatomia rozłożona i przekrój, podróż do mikroskali EET (jawnie oznaczony jakościowy schemat mechanizmów EET), 3D piny strat napięcia z suwakiem `R_ext` na żywo, interaktywny przekrój pola 1D L2 w porowatej anodzie oraz 30-dniowy timelapse rozruchu biofilmu z prawdziwego workera.
3. **Poziomy modelu (`L0` / `L1` / `L2`), przemiatanie, niepewność i kalibracja:**
   - **Rdzeń `L0`/`L1`/`L2` i własne materiały anodowe (`#45`):** jednokomorowe **Air-Cathode MFC** (bezmembranowe lub z separatorem i udokumentowanym prawem grubości `resolveMembraneSeparator()` — Nafion `51–183 µm`, ceramika `3–8,5 mm`, CMI-7000) oraz **H-Cell (PEM)**; lokalny warsztat własnych anod Air-Cathode (`#45`: niezmienne rewizje, jawne statusy `measured`/`fitted`/`assumed`/`unknown` z `unknown ≠ 0`, brak sztucznego mapowania BET/prekursora na aktywność, dopasowane porównanie z materiałami wzorcowymi, walidowany import/eksport JSON i CSV) oraz jednolity rezolwer grubości anody (`resolveAnodeThicknessDomain`); przyspieszony solwer `L2` (`N = 40`, warm-start ze zgodnością `≤ 8,6e-13 V`, przyspieszenie `3,9×–10,2×`, profil `i_v(x) = a_s·j_F(x)`, zachowana masa biofilmu i zmiatanie O₂), termodynamika pary elektrodowej (fermentowalna glukoza → para octanowa), uwzględnienie `HCO₃⁻` dla pH (`+7,4..+14,8 mV/pH`, `pH ~6,5–9,0`), wrażliwe na wielkość liter prefiksy SI CSV (`mΩ` ≠ `MΩ`) i domknięty 3-ścieżkowy bilans ChZT.
   - **Narzędzia badawcze (`compute.worker.ts`):** przemiatanie 1D i mapy ciepła interakcji 2D (w tym grubość separatora `membraneThicknessM`), wykresy obsługujące dotyk i klawiaturę wraz z dostępnymi tabelami danych, kontrolowane macierze 2–8 materiałów/katalizatorów/mikroorganizmów/substratów, analiza niepewności LHS (`Triangular(min, nominal, max)` wyłącznie po udokumentowanych zakresach katalogowych + czułość Spearmana `ρ_S`), zsynchronizowany widok dwóch reaktorów 2D oraz eksport publikacyjnych SVG (czytelnych niezależnie od motywu ciemnego), CSV i JSON.
   - **Walidacja i kalibracja (`Analiza` i `Walidacja`):** lokalny import CSV, benchmarki DOI (Cheng 2006 `10.1016/j.elecom.2006.01.010`, Liu & Logan 2004, Ahn & Logan 2013), ograniczona kalibracja LM (L1 i L2 Tier 1A/1B) z bramką Fishera `κ_F`, przedziały Student-`t` 95% i eksport CAD STL/OBJ.

## Fundamenty techniczne i zmierzone bramki jakości

- **Stos produkcyjny, 3D i pełny tryb mobilny:** **Vite 7 + React + ścisły TypeScript + Three.js/R3F WebGL2 + fallback 2D SVG (z wyborem pól L2)**, proceduralne tekstury PBR elektrod, realistyczne smugi O₂ i krople zalania GDL, optyka PMMA, dwujęzyczny moduł obciążenia OLED, warstwa EPS ze skalą `cm`/`mm`/`µm`, adaptacyjny tryb jakości `'auto'` (`Auto`/`HQ`/`Śr.`/`Eco`), `frameloop="demand"` wstrzymywany poza ekranem/w tle, odzyskiwanie `webglcontextlost`, ścisłe CSP bez `unsafe-inline` (`public/_headers` i Nginx) oraz pełnowartościowy interfejs mobilny/tabletowy (układ dwukolumnowy `1024×768`, przyklejony pasek KPI na żywo z podglądem 3D, cele dotykowe `≥ 44×44 px`, przełącznik obracania 3D vs przewijania strony).
- **Zweryfikowane wyniki lokalne (baza `2026-12-14`: `Linux 2 vCPU`, Node `v24.19.0`, Chromium `1259` SwiftShader — rasteryzacja programowa, NIE sprzętowe GPU; mobile/tablet przez emulację Chromium — NIE fizyczny telefon; odświeżenie dla `2026-12-20` po uruchomieniu `run-gates.mjs`):** **`192/192` testów jednostkowych (`17` plików)**, **`21` desktop E2E + `5` mobilnych/tabletowych E2E** (zero selektorów pozycyjnych `.nth()`), **`0` podatności `npm audit`**, **`0` naruszeń ścisłego CSP**, główna paczka `index-*.js` **`448,5 kB` raw / `133,1 kB` gzip** (`-34,1%` raw / `-28,5%` gzip), start 2D **`329,5 kB` gzip**, **`0 B` `vendor-three`** w trybie Pokaz bez WebGL, całość **`717,5 kB` gzip** (budżet `5 000 kB`), bezczynność Air-Cathode **`p50 = 16,7 ms` / `0` draw calls** oraz **`0` wycieków WebGL/DOM** w 5 cyklach przełączania i resetu (`buffersCreated -40,2%`).
- **Uczciwe ograniczenia naukowe:** nie zamodelowano jeszcze spadku mocy od transportu kationów i rozwarstwienia pH przy separatorze obserwowanego w Liu & Logan (2004) (`F15`); katalizatory `2e⁻`/H₂O₂ korzystają z globalnego odniesienia `4e⁻` (`1,229 V`); niepełne utlenianie mleczanu przez *Shewanella* (`4e⁻`) jest przybliżone pełnym utlenianiem (`12e⁻`); poniżej `pH ~6,35` zmienia się równowaga `CO₂(aq)`/`HCO₃⁻`; zewnętrzna kalibracja na surowych danych laboratoryjnych pozostaje zadaniem przyszłym.
- **Baza odniesienia (`MESS-Simulations`):** repozytorium [`Messai-io/MESS-Simulations`](https://github.com/Messai-io/MESS-Simulations) przypięte w [`vendor/mess-simulations/`](vendor/mess-simulations/) (MIT) oraz otwarte katalogi `Messai-io` udokumentowane w [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## Dokumentacja i katalogi — od czego zacząć

### Dokumentacja po polsku (`docs/pl/`)
- [Model biologiczny: mikroorganizmy, biofilm i konsorcja mieszane](docs/pl/MODEL_BIOLOGICZNY.md)
- [Model grubości anody w Air-Cathode MFC](docs/pl/MODEL_GRUBOSCI_ANODY_AIR_CATHODE.md)
- [Architektura, audyt MESS-Simulations i plan dwóch trybów](docs/pl/ARCHITEKTURA_I_DECYZJE.md)
- [Tłumaczenie README biblioteki MESS-Simulations (z uwagami audytowymi)](docs/pl/mess-simulations-README.pl.md)
- [Tłumaczenie referencji równań MESS-Simulations (z uwagami audytowymi)](docs/pl/mess-simulations-equations.pl.md)

### Dokumentacja techniczna po angielsku (`docs/`)
- [Product vision, visual direction and delivery plan](docs/ROADMAP.md)
- [Scientific model and validation plan](docs/SCIENCE.md)
- [Air-cathode anode-thickness model specification](docs/AIR_CATHODE_ANODE_THICKNESS_MODEL.md)
- [Architecture, MESS-Simulations audit and dual-mode decisions](docs/ARCHITECTURE_AND_DECISIONS.md)
- [ADR-0001: Production architecture, dependency lifecycle and static hosting](docs/adr/0001-production-architecture-and-hosting.md)
- [Production operations, deployment & rollback runbook](docs/OPERATIONS_DEPLOY.md)
- [Audit 2026-12-13: separator thickness, electrode-couple thermodynamics & harness](docs/audits/AUDIT_2026-12-13_SEPARATOR_THERMO_HARNESS.md)
- [Issue #1 audit: parameter sensitivity, controls and solver consistency](docs/audits/ISSUE_1_SENSITIVITY_AND_SOLVER_AUDIT.md)
- [Quality baseline, E2E regressions and performance evidence](docs/QUALITY_AND_PERFORMANCE_BASELINE.md)
- [Research and technical references](docs/RESEARCH.md)
- [Agent development harness and quality gates](AGENTS.md)
- [Third-party license notices](THIRD_PARTY_NOTICES.md)

### Struktura kodu i zasobów
- [`vendor/mess-simulations/`](vendor/mess-simulations/) — niemodyfikowana migawka źródłowa `MESS-Simulations` (commit `dfe8c86f0279cd74c40213a389bacd2c3ce9921a`, MIT)
- [`src/i18n/`](src/i18n/) — dwujęzyczny moduł słowników i typów (`EN` / `PL`)
- [`src/simulation/`](src/simulation/README.md) — czysty rdzeń symulacyjny L0/L1/L2, diagnostyka, import CSV i kalibracja (bez DOM/Three.js)
- [`src/worker/`](src/worker/README.md) — warstwa Web Workera i protokół migawek
- [`src/scene/`](src/scene/README.md) — scena 3D reaktora, fallback 2D i kontrakty wizualne
- [`src/features/explore/`](src/features/explore/README.md) — interfejs trybu edukacyjnego (dla laików i uczniów)
- [`src/features/research/`](src/features/research/README.md) — interfejs laboratorium naukowego (parametry, analiza, walidacja, porównania)
- [`src/data/`](src/data/README.md) — wersjonowane presety, katalogi proweniencji SI i benchmarki literaturowe
- [`src/app/`](src/app/README.md) — główna powłoka aplikacji (przełącznik trybów, motywu i języka `PL | EN`)
- [`tests/`](tests/unit/README.md) — testy jednostkowe/numeryczne (`192` testy w `17` plikach) oraz E2E/wizualne (`21` desktop + `5` mobile/tablet)

## Zasady

Symulacja nie jest eksperymentem. Wartości z wbudowanych presetów demonstracyjnych pozostają wyraźnie oznaczone jako ilustracyjne; do czasu kalibracji i walidacji na niezależnych danych laboratoryjnych nie wolno deklarować rzeczywistej wydajności ścieków ani materiałów. Prywatne zbiory danych CSV pozostają wyłącznie lokalnie w przeglądarce. Kod, tekstury i zbiory danych podmiotów trzecich posiadają zweryfikowane licencje i atrybucje w [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

Domyślnym językiem dokumentacji technicznej pozostaje angielski dla ułatwienia współpracy międzynarodowej, natomiast interfejs i kluczowa dokumentacja wspierają równolegle język polski (`PL` / `EN`).
