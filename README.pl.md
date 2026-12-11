# MFC Lab

> **[English version (README.md)](README.md)** | **Wersja polska**

**Interaktywne laboratorium 3D pokazujące, jak ścieki zamieniają się w energię elektryczną — i dlaczego ten proces działa.**

MFC Lab to planowane przeglądarkowe laboratorium wirtualne dla mikrobiologicznych ogniw paliwowych (ang. *Microbial Fuel Cells*, MFC). Jego celem jest połączenie wysokiej jakości, interaktywnej wizualizacji naukowej z przejrzystym, powtarzalnym i stopniowo walidowanym silnikiem symulacyjnym. Projekt ma być na tyle przystępny i ciekawy, by zaciekawić osoby spoza dziedziny (tryb edukacyjny), a jednocześnie wystarczająco rygorystyczny, by mogli z niego korzystać badacze (tryb naukowy).

**Status:** działająca wersja lokalna v0.2 Studio (**bezmembranowe MFC z katodą powietrzną** + **dwukomorowe H-Cell / PEM**, deterministyczny silnik ODE L0/L1 w Web Workerze, otwarte katalogi materiałów/mikroorganizmów/zakresów `p10–p90` z `Messai-io`, rozkład strat, wykres tornado, eksport STL/OBJ/JSON/CSV, historia `Runs` i porównanie `A/B`, pełna dwujęzyczność `PL`/`EN`). Model ma charakter poglądowy i nie jest jeszcze skalibrowany na realnych ściekach.

## Szybki start

```bash
npm install
npm run dev        # http://localhost:5173
npm run verify     # typecheck + lint + testy jednostkowe + build produkcyjny
npm run test:e2e   # testy E2E i weryfikacja wizualna w Playwright
```

## Doświadczenie użytkownika i dwa tryby pracy

Otwierasz laboratorium bezpośrednio w przeglądarce, bez zakładania konta. Uruchamiasz eksperyment dwukomorowego ogniwa MFC zasilanego ściekami, obracasz reaktor, oglądasz przekrój lub widok rozłożony, a następnie przybliżasz kamerę od całej aparatury aż do biofilmu na anodzie.

Projekt łączy dwa uzupełniające się tryby korzystające ze **wspólnego, deterministycznego silnika fizyki i jednej sceny 3D**:

1. **Tryb Edukacyjny (Explore / Ciekawostka naukowa):**
   - Prowadzona ścieżka narracyjna („Ścieki → Bakterie → Elektrony → Prąd”), przystępne analogie i gotowe bezpieczne scenariusze.
   - Klikalne elementy 3D (anoda, katoda, membrana PEM, biofilm, obwód zewnętrzny) z wyjaśnieniami bez zbędnego żargonu.
   - Uproszczone suwaki (np. ładunek zanieczyszczeń, temperatura, obciążenie) z natychmiastową informacją zwrotną i wyraźnym oznaczeniem, że model ma charakter poglądowy.
2. **Laboratorium Naukowe (Research Lab):**
   - Pełna konfiguracja parametrów w kanonicznych jednostkach SI z oznaczeniem pochodzenia danych (`illustrative`, `literature`, `calibrated`) oraz poziomu wierności (`L0` / `L1`).
   - Zegar symulacyjny niezależny od klatek renderingu (`start`/`pauza`/`reset`/`krok`/`seek`, przyspieszenie nawet 30 dni w 60 s), zaplanowane interwencje w czasie.
   - Bilans masy ChZT (COD), ładunku i energii, krzywe polaryzacji (`I–V`, `P–I`) z jawną semantyką pomiaru quasi-ustalonego oraz eksport manifestu JSON i danych CSV.

Ambicją wizualną projektu jest poziom interaktywnego eksponatu nowoczesnego muzeum nauki, a nie generyczny dashboard. Żadna animacja dekoracyjnych cząstek nie może udawać obliczonego zachowania mikroskopowego.

## Fundamenty techniczne

- **Renderer:** Three.js + React + React Three Fiber + TypeScript (WebGL2 jako baza v0.1 oraz dostępny tryb 2D).
- **Silnik naukowy:** niezależny, deterministyczny, świadomy jednostek SI rdzeń w czystym TypeScript (`Float64`), działający w Web Workerze; scena 3D konsumuje wyłącznie niezmienne migawki (*snapshots*) ze znacznikami czasu.
- **Baza odniesienia (`MESS-Simulations`):** repozytorium [`Messai-io/MESS-Simulations`](https://github.com/Messai-io/MESS-Simulations) pobrane i przypięte w [`vendor/mess-simulations/`](vendor/mess-simulations/) na licencji MIT (stanowiące bibliotekę narzędziową i referencyjne komponenty R3F, poddane audytowi przed selektywnym przeniesieniem do `src/`).
- **Najpierw jeden dopracowany reaktor:** skupienie na jednym dwukomorowym MFC zanim pojawią się kolejne topologie.
- **Przejrzystość naukowa:** jawne poziomy wierności (`L0`–`L4`), niepewność, testowalne bilanse masy i ładunku, brak backendu w v0.1.

## Dokumentacja i katalogi — od czego zacząć

### Dokumentacja po polsku (`docs/pl/`)
- [Model biologiczny: mikroorganizmy, biofilm i konsorcja mieszane](docs/pl/MODEL_BIOLOGICZNY.md)
- [Model grubości anody w Air-Cathode MFC](docs/pl/MODEL_GRUBOSCI_ANODY_AIR_CATHODE.md)
- [Architektura, audyt MESS-Simulations i plan dwóch trybów](docs/pl/ARCHITEKTURA_I_DECYZJE.md)
- [Tłumaczenie README biblioteki MESS-Simulations (z uwagami audytowymi)](docs/pl/mess-simulations-README.pl.md)
- [Tłumaczenie referencji równań MESS-Simulations (z uwagami audytowymi)](docs/pl/mess-simulations-equations.pl.md)

### Dokumentacja bazowa po angielsku (`docs/`)
- [Air-cathode anode-thickness model specification](docs/AIR_CATHODE_ANODE_THICKNESS_MODEL.md)
- [Research and technical references](docs/RESEARCH.md)
- [Product vision, visual direction and delivery plan](docs/ROADMAP.md)
- [Scientific model and validation plan](docs/SCIENCE.md)
- [Architecture, MESS-Simulations audit and dual-mode decisions](docs/ARCHITECTURE_AND_DECISIONS.md)
- [Agent development harness and quality gates](AGENTS.md)
- [Third-party license notices](THIRD_PARTY_NOTICES.md)

### Struktura kodu i zasobów
- [`vendor/mess-simulations/`](vendor/mess-simulations/) — niemodyfikowana migawka źródłowa `MESS-Simulations` (commit `dfe8c86f0279cd74c40213a389bacd2c3ce9921a`, MIT)
- [`src/i18n/`](src/i18n/) — dwujęzyczny moduł słowników i typów (`EN` / `PL`)
- [`src/simulation/`](src/simulation/README.md) — czysty rdzeń symulacyjny L0/L1 (bez DOM/Three.js)
- [`src/worker/`](src/worker/README.md) — warstwa Web Workera i protokół migawek
- [`src/scene/`](src/scene/README.md) — scena 3D reaktora i kontrakty wizualne
- [`src/features/explore/`](src/features/explore/README.md) — interfejs trybu edukacyjnego (dla laików i uczniów)
- [`src/features/research/`](src/features/research/README.md) — interfejs laboratorium naukowego (dla badaczy)
- [`src/data/`](src/data/README.md) — wersjonowane presety ścieków i materiałów
- [`src/app/`](src/app/README.md) — główna powłoka aplikacji (przełącznik trybów i języka `PL | EN`)
- [`tests/`](tests/unit/README.md) — testy jednostkowe/numeryczne oraz E2E/wizualne

## Zasady

Symulacja nie jest eksperymentem. Wartości z presetów demonstracyjnych muszą być wyraźnie oznaczone jako ilustracyjne; do czasu walidacji nie wolno deklarować rzeczywistej wydajności ścieków ani materiałów. Dane eksperymentalne można publikować wyłącznie za odpowiednią zgodą. Kod, tekstury i zbiory danych podmiotów trzecich wymagają zweryfikowanych licencji i atrybucji.

Domyślnym językiem dokumentacji technicznej pozostaje angielski dla ułatwienia współpracy międzynarodowej, natomiast interfejs i kluczowa dokumentacja wspierają równolegle język polski (`PL` / `EN`).
