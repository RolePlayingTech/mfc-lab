# MFC Lab

> **[English version (README.md)](README.md)** | **Wersja polska**

**Interaktywne laboratorium 3D pokazujące, jak ścieki zamieniają się w energię elektryczną — i dlaczego ten proces działa.**

MFC Lab to przeglądarkowe, lokalne laboratorium wirtualne dla mikrobiologicznych ogniw paliwowych (ang. *Microbial Fuel Cells*, MFC). Łączy interaktywną wizualizację naukową z przejrzystym, powtarzalnym i stopniowo walidowanym silnikiem symulacyjnym — przystępne dla ciekawych świata odbiorców (tryb edukacyjny) oraz rygorystyczne dla badaczy (tryb naukowy).

**Status (`2026-12-12`, kamienie milowe P0, P1 i P2 zakończone):** wszystkie zgłoszenia **P0** (`#1`, `#2`, `#15`, `#16`), **P1** (`#3`–`#9`, `#13`, `#17`) oraz **P2** (`#10`, `#11`, `#12`, `#18`, `#19`) zostały wdrożone, niezależnie zweryfikowane i zamknięte; odroczone pozostaje **P3** (`#14`). Wbudowane presety pozostają **poglądowe (ilustracyjne)** do czasu kalibracji i walidacji na niezależnych danych eksperymentalnych; nieprzetestowane środowiska (**Firefox**, **Safari/WebKit**, **fizyczne urządzenia mobilne**, **zdalny staging HTTPS**) są jawnie odnotowane.

## Szybki start

```bash
npm ci                    # czysta instalacja z lockfile (Node >=22.12 || >=24, 0 podatności npm audit)
npm run dev               # lokalny serwer deweloperski (http://localhost:5173)
npm run verify            # tsc --noEmit + ESLint 10 + Vitest 5 (147 testów jednostkowych) + build Vite 7
npm run smoke:static      # weryfikacja statycznego serwowania i ścisłego CSP w Node HTTP (bez vite preview)
npm run test:e2e          # testy E2E i weryfikacja wizualna w Playwright (19 testów)
npm run perf:baseline     # profilowanie GPU/SwiftShader, rozmiaru paczek i wycieków WebGL
```

## Zrealizowane możliwości i trzy tryby pracy

Otwierasz laboratorium bezpośrednio w przeglądarce, bez zakładania konta. Wszystkie trzy tryby (**Eksploracja** | **Badania** | **Pokaz / Showcase**) korzystają ze **wspólnego, czysto typowanego rdzenia `Float64` w Web Workerach oraz jednej sceny 3D/2D**:

1. **Układ dwupasmowy (Laboratorium na żywo + Eksperyment w czasie `v0.8.0`):**
   - **Pasmo 1 — Referencyjny stan rozwiniętego biofilmu na żywo:** każda zmiana parametrów natychmiast przelicza napięcie, gęstość prądu, gęstość mocy (`P/A_a`, `P/A_c`, `P/V`), chwilową wydajność kulombowską, krzywe polaryzacji, diagnostykę i geometrię 3D/2D bez klikania *Play*.
   - **Pasmo 2 — Opcjonalny eksperyment dynamiczny i powtarzalne protokoły (`v0.8.0`):** zamrożona migawka konfiguracji (`fresh`/`partial`/`mature`, `7/14/30/60 dni`), deterministyczny integrator RK4 dzielący kroki dokładnie na znacznikach interwencji (`< 1e-5` między `1×..43200×` i *seek*), zachowywanie przyszłych interwencji przy przewijaniu wstecz, rozróżnienie **Odtwórz protokół** vs **Reset (te same ustawienia)** oraz eksport/import protokołów JSON v0.8.
2. **Dedykowany tryb prezentacyjny (`Pokaz` / `?mode=showcase`):**
   - Leniwie ładowany pełnoekranowy tryb wystawowo-konferencyjny współdzielący ten sam kontekst WebGL `StudioScene` i silnik fizyczny: 6 dwujęzycznych rozdziałów (`PL`/`EN`), anatomia rozłożona i przekrój, podróż do mikroskali EET (jawnie oznaczony jakościowy schemat mechanizmów EET), 3D piny strat napięcia z suwakiem `R_ext` na żywo, interaktywny przekrój pola 1D L2 w porowatej anodzie oraz 30-dniowy timelapse rozruchu biofilmu z prawdziwego workera.
3. **Drabina wierności (`L0` / `L1` / `L2`), sweepy, niepewność i kalibracja:**
   - **Rdzeń `L0`/`L1`/`L2`:** jednokomorowe **Air-Cathode MFC** (bezmembranowe lub z opcjonalnym PEM) i **H-Cell (PEM)**; ujednolicona kinetyka `n = 1` (L1/L2), zachowana masa biofilmu w `L2` (`N = 40`), termodynamika Nernsta zależna od substratu (`octan`, `mleczan`, `glukoza`, `ścieki`), aktywny parametr `maxUptakeRatePerS` oraz domknięty 3-ścieżkowy bilans ChZT.
   - **Narzędzia badawcze (`compute.worker.ts`):** sweepy 1D, mapy cieplne interakcji 2D (np. rozstaw × grubość anody), kontrolowane macierze 2–8 materiałów/katalizatorów/mikroorganizmów/substratów, analiza niepewności LHS (`Triangular(min, nominal, max)` wyłącznie po udokumentowanych zakresach katalogowych + czułość Spearmana `ρ_S`), zsynchronizowane porównanie bliźniaczych reaktorów 2D oraz eksport publikacyjnych SVG/CSV/JSON.
   - **Walidacja i kalibracja (`Analiza` i `Walidacja`):** lokalny import CSV, benchmarki DOI (m.in. Cheng 2006 `10.1016/j.elecom.2006.01.010`), ograniczona kalibracja LM (L1 i L2 Tier 1A/1B) z bramką Fishera `κ_F`, przedziały Student-`t` 95% i eksport CAD STL/OBJ.

## Fundamenty techniczne i zmierzone bramki jakości

- **Stos produkcyjny i wizualizacja 3D:** **Vite 7 + React + ścisły TypeScript + Three.js/R3F WebGL2 + fallback 2D SVG**, proceduralne tekstury PBR materiałów elektrod (`cloth`, `felt`, `brush`, perforowana `stainless-mesh`, piana Voronoi, granulat), optyka PMMA, moduł obciążenia OLED, warstwa EPS ze skalą `cm`/`mm`/`µm`, profil 1D L2 na przekroju anody, skalowanie jakości (`HQ`/`Bal`/`Eco`), ścisłe CSP bez `unsafe-inline` (`public/_headers`) i kompaktowy nagłówek mobilny.
- **Zweryfikowane wyniki lokalne:** **`147/147` testów jednostkowych (`15` plików)**, **`19/19` testów Playwright E2E**, **`0` podatności `npm audit`**, **`0` naruszeń ścisłego CSP** (Lab, Sweepy, Niepewność, Pokaz), **`667,27 kB` gzip** całej paczki (budżet `5 000 kB`), **stałe 60 FPS (`p50 = 16,7 ms`, `p95 = 16,7–16,8 ms`)** na GPU sprzętowym (`AMD Radeon 760M D3D11`, `100`/`106` wywołań rysowania, `-27–33%` trójkątów), **`126,4–148,6 ms`** dla skoku 30/60 dni w workerze oraz **0 wycieków zasobów WebGL**.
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
- [`tests/`](tests/unit/README.md) — testy jednostkowe/numeryczne (`118`) oraz E2E/wizualne (`14`)

## Zasady

Symulacja nie jest eksperymentem. Wartości z wbudowanych presetów demonstracyjnych pozostają wyraźnie oznaczone jako ilustracyjne; do czasu kalibracji i walidacji na niezależnych danych laboratoryjnych nie wolno deklarować rzeczywistej wydajności ścieków ani materiałów. Prywatne zbiory danych CSV pozostają wyłącznie lokalnie w przeglądarce. Kod, tekstury i zbiory danych podmiotów trzecich posiadają zweryfikowane licencje i atrybucje w [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

Domyślnym językiem dokumentacji technicznej pozostaje angielski dla ułatwienia współpracy międzynarodowej, natomiast interfejs i kluczowa dokumentacja wspierają równolegle język polski (`PL` / `EN`).
