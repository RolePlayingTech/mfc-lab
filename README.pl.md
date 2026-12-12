# MFC Lab

> **[English version (README.md)](README.md)** | **Wersja polska**

**Interaktywne laboratorium 3D pokazujące, jak ścieki zamieniają się w energię elektryczną — i dlaczego ten proces działa.**

MFC Lab to przeglądarkowe, lokalne laboratorium wirtualne dla mikrobiologicznych ogniw paliwowych (ang. *Microbial Fuel Cells*, MFC). Łączy interaktywną wizualizację naukową z przejrzystym, powtarzalnym i stopniowo walidowanym silnikiem symulacyjnym — przystępne dla ciekawych świata odbiorców (tryb edukacyjny) oraz rygorystyczne dla badaczy (tryb naukowy).

**Status (`2026-12-12`, kamienie milowe P0 i P1 zakończone):** wszystkie **3 zgłoszenia P0** (`#1`, `#2`, `#15`) oraz wszystkie **8 zgłoszeń P1** (`#3`, `#4`, `#5`, `#6`, `#7`, `#8`, `#9`, `#13`) zostały wdrożone, niezależnie zweryfikowane i zamknięte; otwarte pozostają elementy roadmapy P2 (`#10`, `#11`, `#12`) oraz P3 (`#14`). Wbudowane presety pozostają **poglądowe (ilustracyjne)** do czasu kalibracji i walidacji na niezależnych danych eksperymentalnych; nieprzetestowane środowiska (**Firefox**, **Safari/WebKit**, **fizyczne urządzenia mobilne**, **zdalny staging HTTPS**) są jawnie odnotowane.

## Szybki start

```bash
npm ci                    # czysta instalacja z lockfile (Node >=22.12 || >=24, 0 podatności npm audit)
npm run dev               # lokalny serwer deweloperski (http://localhost:5173)
npm run verify            # tsc --noEmit + ESLint 10 + Vitest 5 (118 testów jednostkowych) + build Vite 7
npm run smoke:static      # weryfikacja statycznego serwowania i ścisłego CSP w Node HTTP (bez vite preview)
npm run test:e2e          # testy E2E i weryfikacja wizualna w Playwright (14 testów)
npm run perf:baseline     # profilowanie GPU/SwiftShader, rozmiaru paczek i wycieków WebGL
```

## Zrealizowane możliwości i dwa tryby pracy

Otwierasz laboratorium bezpośrednio w przeglądarce, bez zakładania konta. Oba tryby korzystają ze **wspólnego, czysto typowanego rdzenia `Float64` w Web Workerze oraz jednej sceny 3D/2D**:

1. **Układ dwupasmowy (Laboratorium na żywo + Eksperyment w czasie):**
   - **Pasmo 1 — Referencyjny stan rozwiniętego biofilmu na żywo:** każda zmiana parametrów natychmiast przelicza napięcie, gęstość prądu, gęstość mocy (`P/A_a`, `P/A_c`, `P/V`), chwilową wydajność kulombowską, krzywe polaryzacji, diagnostykę i geometrię 3D/2D bez klikania *Play* (stan referencyjny jest jawnie oznaczony jako migawka, a nie udowodniony stan ustalony).
   - **Pasmo 2 — Opcjonalny eksperyment dynamiczny w czasie:** zamrożona migawka konfiguracji, wybór stanu początkowego (`świeże zaszczepienie` / `częściowo rozwinięty` / `dojrzały`), czas trwania `7/14/30/60 dni`, deterministyczny integrator RK4 niezależny od prędkości (`Start`/`Pauza`/`+1h`/`+1d`/`Reset`/`Seek`), rejestrowane interwencje bez cichego nadpisywania historii, jawne kryterium stabilizacji oraz nakładki porównawcze trajektorii.
2. **Drabina wierności (`L0` / `L1` / `L2`) i fizyka sprzężona:**
   - **Topologie:** jednokomorowe **Air-Cathode MFC** oraz dwukomorowe **H-Cell (PEM)**.
   - **Rdzeń `L0`/`L1`/`L2`:** benchmark obwodowy `L0`, model zredukowany `L1` oraz **solwer `L2` 1D FVM porowatej anody** (`N = 40`, `Float64Array`, blokowy algorytm Thomasa 4×4 z obliczonymi polami `S(x)`, `O₂(x)`, `j_F(x)`).
   - **Katalogi z proweniencją (`catalogSchemaVersion 1.0.0`) i mechanizmy:** rozdzielenie BET, powierzchni bio-dostępnej, ECSA i przewodności (bez zniekształcenia `sqrt(BET)`), kinetyka ORR `n_rds = 1` z krzywą obciążenia katalizatorem, dwuwarstwowy transport tlenu w GDL i zalanie, niezależne pola `A_a`/`A_c`, skalowanie Arrheniusa `σ(T)`/`i₀(T)` (`conductivityBasis`), półogniwa Nernsta `SHE` / `Ag/AgCl`, rozdzielone `catholytePh` w H-Cell, nieprzycięty człon ChZT, 3-ścieżkowy bilans ChZT, 4-stanowy rozruch biofilmu (`δ_b µm`) oraz kompatybilność substrat–mikroorganizm.
3. **Diagnostyka naukowa, import CSV, kalibracja i walidacja (`Analiza` i `Walidacja`):**
   - Polaryzacja półogniw (`SHE | Ag/AgCl`), wykres Tafela ORR katody, wyjaśniacz mechanizmu ograniczającego (kontrfaktyczne odciążenie `-10%`) i nieczułości parametrów oraz porównanie materiałów w identycznych warunkach w Web Workerze.
   - Lokalny import plików CSV (dane nie opuszczają przeglądarki), dopasowane benchmarki literaturowe z DOI (`published_table_exact`, oddzielone od danych syntetycznych), ograniczona kalibracja LM z bramką identyfikowalności Fishera `κ_F`, przedziały ufności Student-`t` 95%, ocena na niezależnym zbiorze walidacyjnym (*held-out*), jawna blokada kalibracji 30-dniowej biologii z samej polaryzacji oraz eksport JSON/CSV/STL/OBJ.

## Fundamenty techniczne i zmierzone bramki jakości

- **Stos produkcyjny:** jednopakietowy **Vite 7 + React + ścisły TypeScript + Three.js/R3F WebGL2 + dostępny fallback 2D SVG**, leniwe ładowanie sceny 3D (`React.lazy`) i eksporterów STL/OBJ, `sourcemap: 'hidden'`, ścisłe CSP (`public/_headers`), `WebGLErrorBoundary` i zwalnianie kontekstu `WEBGL_lose_context`.
- **Zweryfikowane wyniki lokalne (`85b6f60`):** **`118/118` testów jednostkowych**, **`14/14` testów Playwright E2E**, **`0` podatności `npm audit`**, **`515,0 kB` gzip** całej paczki uruchomieniowej (budżet `5 000 kB`), **stałe 60 FPS (`p50/p95 = 16,7 ms`)** na GPU sprzętowym (`AMD Radeon 760M D3D11`, redukcja wywołań rysowania o `-50,7%` do `102`/`97` na klatkę), **`95–98 ms`** dla skoku 30/60 dni w workerze oraz **0 wycieków zasobów WebGL**.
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
