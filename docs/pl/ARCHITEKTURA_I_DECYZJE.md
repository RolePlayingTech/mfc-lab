# Architektura, audyt MESS-Simulations i plan dwóch trybów (PL)

> **Wersja angielska:** [`docs/ARCHITECTURE_AND_DECISIONS.md`](../ARCHITECTURE_AND_DECISIONS.md)  
> **Decyzja architektury produkcyjnej (Issue #15):** [`docs/adr/0001-production-architecture-and-hosting.md`](../adr/0001-production-architecture-and-hosting.md)  
> **Data:** `2026-12-10` (aktualizacja produkcyjna: `2026-12-11`) | **Status:** dokument decyzyjny bazowy + ADR-0001

### Kierunek architektury produkcyjnej i hostingu statycznego (2026-12-11, ADR-0001)

Na podstawie audytu zależności, testów wydajnościowych solwerów L1/L2 oraz weryfikacji statycznego serwowania paczki `dist/` ([ADR-0001](../adr/0001-production-architecture-and-hosting.md)) zatwierdzono następujące decyzje:

- **Frontend i budowanie:** Pozostajemy przy **Vite SPA + React + ścisły TypeScript** w jednym pakiecie. Brak korzyści z SSR (Next.js) dla interaktywnej sceny WebGL2 i Web Workera; ewentualne strony informacyjne/SEO mogą powstać niezależnie (np. statyczny Astro).
- **Silnik obliczeniowy (`Float64` w Web Workerze):** Czysty TypeScript bez zależności DOM/React/Three spełnia budżety z dużym zapasem dla L0, L1 (60 dni w `80–98 ms`) oraz prototypu 1D L2 reakcja-dyfuzja ($N=40$, błąd prądu `<0,014%`: `0,35 ms` dla punktu pracy, `12,7 ms` dla 30-punktowej krzywej polaryzacji, `2,72 s` dla 60 dni niejawnie). Rust/C++ WASM nie jest uzasadniony przed L3/L4.
- **Renderer 3D:** Pozostajemy przy **Three.js + R3F WebGL2 + dostępny fallback 2D SVG**; WebGPU/TSL pozostaje osobnym spikiem na v0.3+, Babylon.js odrzucono, a `vtk.js` zarezerwowano wyłącznie na ewentualne siatki objętościowe CFD (L3/L4).
- **Bezpieczeństwo zależności (etapowanie bez wersji alpha/rc):** Środowisko produkcyjne ma `0` podatności; w Etapie 1A zaktualizowano narzędzia budowania i testów (`vite@^7.3.8`, `@vitejs/plugin-react@^5.2.0`, `vitest@^5.1.2`, `@types/node@^22.15.0`, `typescript@~5.9.3`, pole `engines`), usuwając wszystkie `6` podatności `npm audit`, a w Etapie 1B zaktualizowano linter do `eslint@^10.16.0` (`@eslint/js@^10.0.1`, `eslint-plugin-react-hooks@^7.1.1`, `globals@^17.15.0`, `typescript-eslint@^8.75.0`), eliminując wycofanego `eslint@9.39.5`. Etap 2 (atomowa migracja `React 19 + R3F 9 + Drei 10 + Three 0.187`) odroczono do czasu wdrożenia poprawek naukowych (#1, #2).
- **Utwardzenie paczki i hosting:** Zastosowano `sourcemap: 'hidden'`, podział paczek Rollup `manualChunks` (`vendor-react`, `vendor-r3f`, `vendor-three`), ikonę `public/favicon.svg`, nagłówki `public/_headers` (ścisłe CSP bez `unsafe-inline`/`unsafe-eval`, brak COOP/COEP) oraz niezależny test statyczny `npm run smoke:static` (zamiast `vite preview`). Docelowo wspieramy niezależny od dostawcy statyczny HTTPS (**Cloudflare Workers Static Assets** lub **Caddy / Nginx**). Nieprzetestowane środowiska (prawdziwe GPU, Firefox, Safari/WebKit, urządzenia mobilne, zdalny HTTPS) pozostają jawnie odnotowane w ADR-0001.

---

Niniejszy dokument realizuje wymaganie noty decyzyjnej z [`AGENTS.md`](../../AGENTS.md): zawiera audyt pobranej migawki `Messai-io/MESS-Simulations`, wybór renderera oraz modelu naukowego dla pierwszego wycinka wertykalnego (v0.1), a także projekt architektury dla **dwóch grup odbiorców** (**Tryb Edukacyjny** vs **Laboratorium Naukowe**) wraz z obsługą języków `PL` i `EN`.

---

## 1. Audyt bazy źródłowej: `Messai-io/MESS-Simulations`

- **Repozytorium źródłowe:** `https://github.com/Messai-io/MESS-Simulations`
- **Przypięty commit:** `dfe8c86f0279cd74c40213a389bacd2c3ce9921a`
- **Lokalna migawka:** [`vendor/mess-simulations/`](../../vendor/mess-simulations/)
- **Licencja:** `MIT` (`Copyright (c) 2025 MESSAI Community`; `CITATION.cff` wskazuje autora Sama Fronsa, `@messai-io/mess-simulations` v0.1.0)
- **Charakter projektu:** Jest to **biblioteka TypeScript** o rozmiarze ~59 KB (1 plik narzędzi matematycznych + 14 komponentów React Three Fiber z prostych brył geometrycznych). **Nie** jest to samodzielna, uruchamialna aplikacja webowa — brakuje Vite/HTML, solwera ODE w czasie, Web Workera, wykresów oraz interfejsu, a jego `tsconfig.json` dziedziczy po nieistniejącym pliku monorepo `../../tsconfig.base.json`.

### Zweryfikowane błędy i ograniczenia oryginału
1. **Błąd konwersji jednostek (pomyłka 1000×):** Funkcja `UnitConversions.amperePerM2ToMicroAmperePerCm2(am2)` oblicza `am2 / 10` zamiast `am2 * 100` (`1 A/m² = 10⁶ μA / 10⁴ cm² = 100 μA/cm²`).
2. **Niejednoznaczny parametr w równaniu Arrheniusa:** `TemperatureDependence.arrhenius(temperature, activationEnergy = 6000)` liczy `Math.exp(-activationEnergy * (1 / T - 1 / T_std))` z pominięciem stałej gazowej `R`. Domyślna wartość `6000` jest więc w istocie ilorazem `Ea / R` w kelwinach `[K]`, a nie energią aktywacji w `J/mol`.
3. **Brak dynamicznego silnika bilansowego:** Wszystkie funkcje w `scientific-calculations.ts` są bezstanowe. Brakuje bilansu masy ChZT (COD), bilansu ładunku/elektronów, solwera punktu pracy na krzywej polaryzacji, a `Biofilm.thicknessGrowth` to jedynie zamknięty wzór heurystyczny.
4. **Wady warstwy 3D:**
   - `ElectronFlowParticles.tsx` renderuje elektrony przelatujące bezpośrednio przez komory z cieczą i membranę zamiast po zewnętrznym przewodzie (błąd fizyczny sprzeczny z kontraktem wizualnym w `docs/ROADMAP.md`).
   - `BiofilmLayer.tsx` wywołuje `Math.random()` wewnątrz `useFrame()` w każdej klatce (niedeterministyczne drgania obiektów).
   - `ElectronFlowParticles.tsx` alokuje nowe obiekty `THREE.Vector3` dla każdej cząstki w każdej klatce.
   - `DualChamberReactor.tsx` zawiera zaszyte na stałe angielskie etykiety `userData` i rzutowania `as any` przy zwalnianiu pamięci.

### Werdykt dla poszczególnych plików

| Plik źródłowy | Werdykt | Plan działania w MFC Lab v0.1 |
| --- | --- | --- |
| `src/core/scientific-calculations.ts` | **Selektywne przeniesienie z poprawkami** | Przenieść do `src/simulation/` stałe `PHYSICAL_CONSTANTS`, `Electrochemistry` (`nernst`, `butlerVolmer`, `tafel`), `MassTransfer` (`monod`, `haldane`, `sherwood`), `pHDependence` i `TemperatureDependence` — w kanonicznych jednostkach SI, z poprawionym `amperePerM2ToMicroAmperePerCm2`, jawnym rozróżnieniem `Ea` i `Ea/R` oraz testami jednostkowymi. |
| `DualChamberReactor.tsx`, `MFCModel.tsx`, `ExternalCircuit.tsx` | **Wyłącznie inspiracja strukturalno-wymiarowa** | Napisać od nowa w `src/scene/` z realistycznymi wymiarami parametrycznymi, widokiem przekroju (*cutaway*) i rozłożonym (*exploded*), materiałami szkła/cieczy/włókniny węglowej, dwujęzycznymi etykietami i pewnym zwalnianiem zasobów WebGL. |
| `ElectronFlowParticles.tsx`, `BiofilmLayer.tsx`, `ProtonFlowVisualization.tsx` | **Nie przenosić bezpośrednio** | Zastąpić deterministycznymi instancjami/shaderami zgodnymi z kontraktem wizualnym (elektrony wyłącznie w obwodzie zewnętrznym, brak `Math.random()` i alokacji w pętli `useFrame`). |
| `AlgaeFuelCell`, `BenchtopReactor`, `MicrofluidicCell`, `NanowireMFCModel`, `StackedFuelCell`, `MECModel`, `MDCModel`, `MESModel` | **Zachować na kolejne etapy (v0.4+)** | Pozostawić w `vendor/mess-simulations/` jako referencję pod przyszłe topologie; w v0.1 skupić się w 100% na jednym dopracowanym dwukomorowym MFC. |

---

## 2. Wybór renderera i modelu naukowego (nota decyzyjna)

### A. Renderer: WebGL2 (Three.js + React Three Fiber + Drei) dla v0.1
- **Porównane warianty:**
  1. **WebGL2 (Three.js + React Three Fiber + Drei)** — **wybrany dla v0.1**
  2. **WebGPURenderer + TSL**
  3. **VTK.js**
- **Uzasadnienie:**
  - WebGL2 działa przewidywalnie na desktopowych i mobilnych przeglądarkach (Chromium, Firefox, Safari) oraz pozwala na deterministyczne testy zrzutów ekranu w Playwright bez flag eksperymentalnych.
  - Dwukomorowy reaktor wymaga czystych materiałów PBR, płaszczyzn przekroju, płynnych przejść kamery, instancjonowania biofilmu/cząstek oraz dostępnego widoku zastępczego 2D — WebGL2 obsługuje to bez ryzyka niedojrzałości sterowników.
  - WebGPU/TSL oraz VTK.js pozostają opcją rozwojową (v0.3+) po osobnym benchmarku i pojawieniu się danych objętościowych CFD.

### B. Silnik naukowy: czysty rdzeń TypeScript (`Float64`) L0 + L1 w Web Workerze
- **Porównane warianty:**
  1. **Same bezstanowe wzory z `MESS-Simulations`** — odrzucone (brak zachowania masy i ładunku, brak ewolucji czasowej).
  2. **Czysty moduł TypeScript (`Float64`) z modelami L0 i L1 w Web Workerze** — **wybrany dla v0.1**
  3. **Rust/WASM lub CFD w przeglądarce** — odrzucone dla v0.1 (zbędna złożoność dla układu 2–4 równań różniczkowych).
- **Uzasadnienie:**
  - **Poziom L0 (benchmark analityczny):** stałe $E_{\text{oc}}$ i $R_{\text{int}}$ ($I = E_{\text{oc}}/(R_{\text{int}} + R_{\text{ext}})$). Służy do weryfikacji analitycznej oraz edukacyjnego wyjaśnienia dopasowania obciążenia ($P_{\max}$ przy $R_{\text{ext}} = R_{\text{int}}$).
  - **Poziom L1 (dwukomorowe MFC o idealnym wymieszaniu):** deterministyczne całkowanie w czasie bilansu biodegradowalnego ChZT ($S$), biomasy anodowej ($X$), skumulowanego ładunku ($Q_e$) oraz energii ($E_J$) w kanonicznych jednostkach SI (`kg O₂-eq/m³`, `m³`, `m²`, `s`, `K`, `Ω`, `A`, `V`), sprzężone z solwerem nieliniowym prądu ogniwa (potencjał Nernsta pomniejszony o straty aktywacyjne, omowe i dyfuzyjne, ograniczony podażą elektronów z substratu).
  - **Separacja warstw:** `src/simulation/` nie importuje Reacta, DOM ani Three.js i uruchamia się identycznie w Node (Vitest) oraz w Web Workerze. Scena 3D wyłącznie odczytuje niezmienne migawki (*snapshots*).

---

## 3. Architektura dwóch trybów (`Tryb Edukacyjny` vs `Laboratorium Naukowe`)

Oba tryby korzystają ze **wspólnego, pojedynczego źródła prawdy**: tego samego deterministycznego Web Workera fizyki oraz tej samej sceny 3D reaktora. Tryb edukacyjny **nie** używa uproszczonych „udawanych” liczb — prezentuje ten sam stan fizyczny, ale w przystępnej formie i z bezpiecznym zakresem nastaw.

| Aspekt | Tryb 1: **Tryb Edukacyjny (Explore / Ciekawostka)** | Tryb 2: **Laboratorium Naukowe (Research Lab)** |
| --- | --- | --- |
| **Odbiorcy** | Osoby spoza dziedziny, uczniowie, pasjonaci nauki | Naukowcy, inżynierowie, dydaktycy prowadzący eksperymenty |
| **Prowadzenie i narracja** | 4-etapowa opowieść wizualna („Ścieki → Biofilm → Elektrony → Prąd”), analogie z życia codziennego | Pełny warsztat badawczy z jawnymi jednostkami SI, oznaczeniem wierności (`L0`/`L1`), inspektorem równań i założeń |
| **Sterowanie parametrami** | Gotowe scenariusze („Start ogniwa”, „Maksimum mocy”, „Wyczerpanie pokarmu”) + 3–4 proste suwaki | Pełna konfiguracja parametrów, tryb wsadowy/przepływowy, presety materiałowe z pochodzeniem (`illustrative` / `literature`), zdarzenia czasowe |
| **Widok 3D i nakładki** | Klikalne karty anatomii reaktora, bezpieczne ujęcia kamery (Całość, Przekrój, Mikroskop biofilmu) | Ta sama scena 3D + podziałki wymiarowe, nakładki strat elektrochemicznych, tryb pomiaru polaryzacji |
| **Wykresy i wyniki** | Czytelne wskaźniki (Moc, % oczyszczenia ścieków, analogia żarówki/LED) i prosty wykres trendu | Wykresy czasowe (`V`, `I`, `P`, `COD`, `X`), quasi-ustalone krzywe polaryzacji (`I–V`, `P–I`), bilans masy i ładunku, eksport JSON + CSV |
| **Uczciwość naukowa** | Wyraźna etykieta „Model edukacyjny o charakterze poglądowym” | Etykiety pochodzenia parametrów, ostrzeżenia zakresu ważności, status zbieżności numerycznej |

### Przełączanie trybu i języka (`PL` | `EN`)
- Górny pasek aplikacji udostępnia natychmiastowy przełącznik **Trybu (`Edukacja | Laboratorium`)** oraz **Języka (`PL | EN`)**.
- Przełączenie trybu zachowuje bieżący stan symulacji (lub mapuje nastawy w sposób spójny fizycznie) bez nieoczekiwanego resetu obliczeń.
- Moduł `src/i18n/` powstaje od początku jako w pełni dwujęzyczny i ściśle typowany w TypeScript.

---

## 4. Docelowa struktura katalogów i kolejne kroki

```text
c:\repos\mfc-lab\
├── vendor/mess-simulations/     # Przypięta niemodyfikowana baza MIT (dfe8c86f0279)
├── docs/
│   ├── ARCHITECTURE_AND_DECISIONS.md
│   ├── RESEARCH.md / ROADMAP.md / SCIENCE.md
│   └── pl/                      # Polska dokumentacja i tłumaczenia MESS-Simulations
├── src/
│   ├── i18n/                    # Słowniki EN + PL, typy i detekcja języka
│   ├── simulation/              # Czysty rdzeń L0/L1 (bez DOM/Three.js)
│   ├── worker/                  # Web Worker i protokół migawek czasowych
│   ├── scene/                   # Scena 3D R3F (przekrój, widok mikro, fallback 2D)
│   ├── features/
│   │   ├── explore/             # Interfejs Trybu Edukacyjnego
│   │   └── research/            # Interfejs Laboratorium Naukowego
│   ├── data/                    # Wersjonowane presety z metadanymi pochodzenia
│   └── app/                     # Główna powłoka aplikacji i przełączniki
└── tests/
    ├── unit/                    # Testy numeryczne, jednostek, bilansów i i18n
    └── e2e/                     # Testy Playwright (funkcjonalne, zrzuty ekranu, mobile)
```

### Plan kolejnych kroków wdrożeniowych
1. **Krok A — Szkielet aplikacji i narzędzi:** Konfiguracja `package.json` (Vite + React + ścisły TypeScript + R3F + Drei + Vitest + Playwright + ESLint) z jednym plikiem blokady zależności i skryptem `verify`.
2. **Krok B — Silnik L0/L1 i Web Worker:** Przeniesienie i naprawa wybranych równań z `vendor/mess-simulations`, implementacja modeli L0 i L1 z testami bilansu COD/elektronów oraz uruchomienie workera.
3. **Krok C — Scena 3D i oba tryby UI (`PL` / `EN`):** Zbudowanie proceduralnego dwukomorowego reaktora (przekrój, widok rozłożony, zbliżenie biofilmu, widok 2D) oraz interfejsów `Explore` i `Research Lab` z przełącznikiem języka `PL | EN`.
4. **Krok D — Testy E2E, regresja wizualna i profilowanie:** Testy Playwright na obu trybach i widokach mobilnych, przegląd zrzutów ekranu oraz pomiary wydajności (FPS / czas klatki / przepustowość workera).


---

## 6. Uwaga UX: wybór poziomu modelu w Laboratorium (2026-12-12)

**Status: zaakceptowany kierunek do uwzględnienia przy kolejnej zmianie interfejsu; notatka projektowa, bez implementacji w tym commicie.**

Obecny przełącznik `L0 / L1 / L2` wybiera **poziom szczegółowości i zakres fizyki modelu**, a nie warunki pracy ogniwa. Interfejs powinien komunikować tę różnicę wprost.

### Proponowane nazwy

| Poziom | Etykieta w interfejsie | Znaczenie |
| --- | --- | --- |
| `L0` | **L0 – Uproszczony obwód** | Analityczny obwód zastępczy `E_oc / R_int`; benchmark elektryczny bez biologii, kinetyki elektrod i transportu. |
| `L1` | **L1 – Biologia i elektrochemia** | Skupiony, dobrze wymieszany model sprzęgający ChZT, biomasę/biofilm, kinetykę Monoda, Butlera–Volmera i straty elektrochemiczne; bez rozkładów przestrzennych wewnątrz anody. |
| `L2` | **L2 – Przestrzenny model anody 1D** | Rozszerzenie L1 o przestrzenne obliczenia metodą objętości skończonych (FVM): profile substratu i tlenu, potencjały fazy stałej i ciekłej oraz lokalna gęstość prądu w porowatej anodzie. |

### Zasady prezentacji w UI

- Dodać widoczną etykietę **„Poziom modelu”** bezpośrednio nad przełącznikiem L0/L1/L2. Nie zmieniać bezrefleksyjnie nagłówka całej karty „Warunki pracy” na „Poziom modelu”: karta zawiera również tryb wsadowy/przepływowy i rezystancję obciążenia. Jeśli potrzebny jest jeden wspólny nagłówek karty, można rozważyć **„Model i warunki pracy”**.
- Dodać krótkie opisy lub podpowiedzi kontekstowe dla każdego poziomu, wyjaśniające zarówno to, co model uwzględnia, jak i najważniejsze ograniczenia (zwłaszcza brak gradientów przestrzennych w L1).
- Zachować oznaczenie pochodzenia parametrów, ale wyraźnie oddzielić je od poziomu modelu. **„Ilustracyjny” / „Literaturowy” / „Skalibrowany” opisuje pochodzenie lub status parametrów, a nie poziom L0/L1/L2**; nie może wyglądać jak kolejny tryb symulacji.
- Rekomendowany punkt startowy dla typowej pracy: **L1**. L0 pozostaje prostym benchmarkiem/analitycznym punktem odniesienia, a L2 trybem do badań wpływu transportu i geometrii porowatej anody.
- Nie sugerować, że wyższy poziom automatycznie oznacza wynik bliższy rzeczywistości. Większa szczegółowość modelu nie zastępuje walidacji; parametry oznaczone jako ilustracyjne nadal dają wyniki poglądowe, również w L2.

