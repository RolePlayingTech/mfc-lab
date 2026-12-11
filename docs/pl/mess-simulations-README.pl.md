# MESS-Simulations (Tłumaczenie dokumentacji źródłowej)

> **Źródło:** [`vendor/mess-simulations/README.md`](../../vendor/mess-simulations/README.md)  
> **Przypięty commit:** `dfe8c86f0279cd74c40213a389bacd2c3ce9921a` | **Licencja:** MIT (`Copyright (c) 2025 MESSAI Community`)

> **[Uwaga audytowa MFC Lab]**
> 1. `MESS-Simulations` to **biblioteka TypeScript** (~59 KB: 1 moduł narzędzi matematycznych + 14 komponentów React Three Fiber), a **nie** gotowa, uruchamialna aplikacja webowa (brak serwera Vite, brak solwera ODE, brak wykresów i interfejsu).
> 2. W pliku `src/core/scientific-calculations.ts` wykryto dwa istotne problemy:
>    - `UnitConversions.amperePerM2ToMicroAmperePerCm2(am2)` liczy `am2 / 10` zamiast `am2 * 100` (błąd o czynnik 1000×; poprawnie `1 A/m² = 100 μA/cm²`).
>    - `TemperatureDependence.arrhenius(temperature, activationEnergy = 6000)` pomija stałą gazową `R` w mianowniku wykładnika, więc parametr `activationEnergy` reprezentuje w praktyce iloraz `Ea / R` w kelwinach [K], a nie energię aktywacji w J/mol.
> 3. Podczas przenoszenia wybranych funkcji do głównego rdzenia `src/simulation/` błędy te zostaną naprawione, a kod zostanie ujednolicony do kanonicznych jednostek SI.

---

<!-- MIRROR_DISCLOSURE_START -->

> **To repozytorium jest lustrzaną kopią podrzędną (*downstream mirror*).** Źródło prawdy znajduje się w monorepo `messai-ai`; niniejszy mirror jest aktualizowany przy kolejnych wydaniach. Zgłoszenia (*Issues*) i dyskusje są mile widziane tutaj. Pull Requesty kierowane do tego mirrora są przekierowywane — zob. [`CONTRIBUTING.md`](../../vendor/mess-simulations/CONTRIBUTING.md).
>
> Historia została zresetowana w ramach konsolidacji monorepo w 2026 roku. Wersje otagowane wcześniej (np. `v0.2.0`) pozostają dostępne jako referencje historyczne.

<!-- MIRROR_DISCLOSURE_END -->

**Narzędzia do symulacji i modelowania opartego na fizyce dla Mikrobiologicznych Systemów Elektrochemicznych (MES)**

Licencja: MIT

## Przegląd

`MESS-Simulations` dostarcza narzędzia symulacyjne oparte na fizyce na potrzeby badań MES:

- **Elektrochemia** — równania Butlera-Volmera, Tafela i Nernsta
- **Modelowanie biofilmu** — tempo wzrostu oparte na kinetyce Monoda, narastanie grubości, odrywanie (*detachment*)
- **Transport masy i kinetyka** — Monod, inhibicja Haldane'a, korelacja Sherwooda
- **Transport gazu** — prawo Henry'ego, szybkość transferu $k_L a$, skład biogazu
- **Wpływ temperatury i pH** — Arrhenius, Van't Hoff, krzywe Gaussa i krzywe asymetryczne
- **Modele reaktorów 3D** — komponenty React Three Fiber (`src/reactors/`)
- **Statystyka** — regresja liniowa, $R^2$, błąd standardowy
- **Konwersje jednostek** — konwersje specyficzne dla systemów MES (temperatura, stężenie, gęstość mocy i prądu)
- **Stałe fizyczne NIST** — tablice `PHYSICAL_CONSTANTS` oraz `MES_CONSTANTS`

## Instalacja (oryginalna z repozytorium źródłowego)

> **Pakiet nie został jeszcze opublikowany w npm.** Kod jest udostępniany źródłowo w trakcie stabilizacji publicznego API.

```bash
git clone https://github.com/Messai-io/MESS-Simulations.git
cd MESS-Simulations && pnpm install && pnpm build
```

Modele reaktorów 3D wymagają `Three.js` jako zależności równorzędnej (`three >=0.150.0`).

> **[Uwaga audytowa MFC Lab]** W niniejszym repozytorium migawka została już pobrana do `vendor/mess-simulations/`. Zauważ, że `vendor/mess-simulations/tsconfig.json` odwołuje się do nieobecnego pliku nadrzędnego monorepo `../../tsconfig.base.json`, dlatego pakiet w katalogu `vendor/` traktujemy jako bazę referencyjną, a właściwy build i testy uruchamiamy w głównym projekcie MFC Lab.

## Funkcjonalności

Obliczenia naukowe są eksportowane jako obiekty przestrzeni nazw z `src/core/scientific-calculations.ts`: `Electrochemistry`, `MassTransfer`, `Biofilm`, `GasTransfer`, `TemperatureDependence`, `pHDependence`, `Statistics`, `UnitConversions` oraz tabele stałych `PHYSICAL_CONSTANTS` i `MES_CONSTANTS`.

### Kinetyka Butlera-Volmera

`Electrochemistry.butlerVolmer(overpotential, exchangeCurrent, alpha?, n?, temperature?)`

Jednostki: `overpotential` ($\eta$) w **woltach [V]**; `exchangeCurrent` (prąd wymiany lub gęstość prądu wymiany $i_0$) w **dowolnej jednostce prądu lub gęstości prądu** — wynik zwracany jest w tej samej jednostce; `alpha` (współczynnik przejścia ładunku $\alpha$) jest **bezwymiarowy** (domyślnie `0.5`); `n` to **liczba przenoszonych elektronów** (domyślnie `2`); `temperature` w **stopniach Celsjusza [°C]** (domyślnie `25`; kod dodaje wewnętrznie `273.15` do uzyskania kelwinów).

```javascript
import { Electrochemistry } from '@messai-io/mess-simulations';

// i0 = 1e-6 A/m², η = 0.1 V, α = 0.5, n = 2, T = 25 °C
// Zwraca wypadkową gęstość prądu w A/m² (ta sama jednostka co exchangeCurrent).
const current = Electrochemistry.butlerVolmer(
  0.1, // nadpotencjał η [V]
  1e-6, // gęstość prądu wymiany i0 [A/m²]
  0.5, // współczynnik przejścia α [bezwymiarowy]
  2, // liczba przenoszonych elektronów n [–]
  25 // temperatura [°C]
);
```

### Równanie Nernsta

`Electrochemistry.nernst(standardPotential, temperature, n, activity?)`

Jednostki: `standardPotential` ($E^0$) w **woltach [V]** (np. względem elektrody wodorowej SHE); `temperature` w **stopniach Celsjusza [°C]** (przeliczana wewnętrznie na kelwiny); `n` to **liczba przenoszonych elektronów** (bezwymiarowa); `activity` to **bezwymiarowy iloraz reakcji / aktywność** (domyślnie `1`). Zwraca potencjał w **woltach [V]**.

```javascript
import { Electrochemistry } from '@messai-io/mess-simulations';

// E = E0 − (RT/nF)·ln(activity)
const E = Electrochemistry.nernst(
  -0.414, // potencjał standardowy E0 [V vs SHE]
  25, // temperatura [°C]
  2, // liczba elektronów n [–]
  1e-3 // człon aktywności (iloraz reakcji) [bezwymiarowy]
);
```

### Kinetyka Monoda

`MassTransfer.monod(substrate, km)` zwraca **bezwymiarowy** współczynnik ograniczenia wzrostu `S / (Km + S)`. Argumenty `substrate` ($S$) oraz `km` (stała półnasycenia $K_m$) muszą być wyrażone w **tej samej jednostce stężenia** (np. oba w mg/L albo oba w mM); jednostki skracają się w ilorazie.

```javascript
import { MassTransfer } from '@messai-io/mess-simulations';

// S = 100 mg/L, Km = 10 mg/L → bezwymiarowy czynnik z zakresu [0, 1)
const factor = MassTransfer.monod(
  100, // stężenie substratu S [mg/L]
  10 // stała półnasycenia Km [mg/L] (ta sama jednostka co S)
);
```

### Korelacja transportu masy (liczba Sherwooda)

Pakiet nie udostępnia bezpośrednio gotowego współczynnika wnikania masy $k$; zamiast niego udostępnia korelację na liczbę Sherwooda. `MassTransfer.sherwood(reynoldsNumber, schmidtNumber)` przyjmuje **bezwymiarowe** liczby Reynoldsa i Schmidta i zwraca **bezwymiarową** liczbę Sherwooda `Sh = 2 + 0.6·Re^0.5·Sc^(1/3)`. Współczynnik wnikania masy należy obliczyć samodzielnie jako `k = Sh · D / L` (dla dyfuzyjności $D$ w m²/s i długości charakterystycznej $L$ w m, uzyskując $k$ w m/s).

```javascript
import { MassTransfer } from '@messai-io/mess-simulations';

const Sh = MassTransfer.sherwood(
  100, // liczba Reynoldsa Re [bezwymiarowa]
  1000 // liczba Schmidta Sc [bezwymiarowa]
);
// k = Sh * D / L, np. D = 1.5e-9 m²/s, L = 0.01 m → k w m/s
const k = (Sh * 1.5e-9) / 0.01;
```

### Stałe fizyczne

Eksportowane jako zamrożony obiekt `PHYSICAL_CONSTANTS`.

```javascript
import { PHYSICAL_CONSTANTS } from '@messai-io/mess-simulations';

console.log(PHYSICAL_CONSTANTS.FARADAY); // 96485.33212 C/mol
console.log(PHYSICAL_CONSTANTS.GAS_CONSTANT); // 8.314462618 J/(mol·K)
console.log(PHYSICAL_CONSTANTS.AVOGADRO); // 6.02214076e23 1/mol
```

### Konwersje jednostek

Konwersje są pojedynczymi funkcjami w przestrzeni nazw `UnitConversions` (nie istnieje klasa `UnitConverter` z ogólną metodą `.convert()`).

```javascript
import { UnitConversions } from '@messai-io/mess-simulations';

// Gęstość mocy: W/m² → μW/cm² (mnożenie przez 100)
const uW_cm2 = UnitConversions.wattPerM2ToMicroWattPerCm2(150); // 15000 μW/cm²

// Temperatura: °C ↔ K
const kelvin = UnitConversions.celsiusToKelvin(25); // 298.15 K
const celsius = UnitConversions.kelvinToCelsius(298.15); // 25 °C
```

> **[Uwaga audytowa MFC Lab]** Funkcja `UnitConversions.amperePerM2ToMicroAmperePerCm2` w oryginale błędnie dzieli przez `10` zamiast mnożyć przez `100` (`1 A/m² = 10⁶ μA / 10⁴ cm² = 100 μA/cm²`). Nie należy jej wywoływać bezpośrednio bez poprawki.

## Modele reaktorów 3D

Katalog `src/reactors/` dostarcza komponenty React Three Fiber (eksporty domyślne), po jednym dla typu systemu — m.in. `MFCModel`, `MECModel`, `MDCModel`, `DualChamberReactor`, `AlgaeFuelCell`, `NanowireMFCModel` i `StackedFuelCell`. Renderuje się je wewnątrz `<Canvas>` z React Three Fiber.

```jsx
import { Canvas } from '@react-three/fiber';
import MFCModel from '@messai-io/mess-simulations/src/reactors/MFCModel';

function ReactorScene(props) {
  return (
    <Canvas>
      <MFCModel {...props} />
    </Canvas>
  );
}
```

## Równania

Szczegółowe równania zaimplementowane w pakiecie wraz z jednostkami opisano w polskim tłumaczeniu [`docs/pl/mess-simulations-equations.pl.md`](./mess-simulations-equations.pl.md) (oryginał: [`vendor/mess-simulations/docs/equations.md`](../../vendor/mess-simulations/docs/equations.md)).
