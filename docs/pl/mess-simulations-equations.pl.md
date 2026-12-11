# Referencja równań — mess-simulations (Tłumaczenie na język polski)

> **Źródło:** [`vendor/mess-simulations/docs/equations.md`](../../vendor/mess-simulations/docs/equations.md)  
> **Kod źródłowy:** [`vendor/mess-simulations/src/core/scientific-calculations.ts`](../../vendor/mess-simulations/src/core/scientific-calculations.ts)  
> **Przypięty commit:** `dfe8c86f0279cd74c40213a389bacd2c3ce9921a`

Niniejszy dokument opisuje równania **tak, jak zostały zaimplementowane** w pliku `src/core/scientific-calculations.ts`, wraz z dokładnymi jednostkami oczekiwanymi przez każdą funkcję. Tam, gdzie kod przyjmuje określoną konwencję (np. temperatura w °C lub współczynnik `n` wewnątrz wykładnika Butlera-Volmera), udokumentowano konwencję zaimplementowaną w kodzie zamiast domyślnej konwencji podręcznikowej.

Stałe używane poniżej (z obiektu `PHYSICAL_CONSTANTS`):

- `F` = stała Faradaya = `96485.33212` C/mol *(uwaga: oryginalny plik `equations.md` podawał `96485.3329`, natomiast w kodzie `.ts` zapisano wartość CODATA 2018: `96485.33212`)*
- `R` = uniwersalna stała gazowa = `8.314462618` J/(mol·K)

Wszystkie wejścia temperaturowe tych funkcji podawane są w **stopniach Celsjusza (°C)**; kod przelicza je wewnętrznie przez `T[K] = T[°C] + 273.15`.

## Równanie Butlera-Volmera

`Electrochemistry.butlerVolmer(overpotential, exchangeCurrent, alpha=0.5, n=2, temperature=25)`

```text
f = F / (R · T)

i = i0 · ( exp( α · n · f · η )  −  exp( −(1 − α) · n · f · η ) )
```

| Symbol | Argument | Jednostka |
| --- | --- | --- |
| `η` | `overpotential` | V |
| `i0` | `exchangeCurrent` | dowolna jednostka prądu lub gęstości prądu; `i` zwracane w tej samej jednostce |
| `α` | `alpha` | bezwymiarowy (domyślnie `0.5`) |
| `n` | `n` | liczba przenoszonych elektronów (domyślnie `2`) |
| `T` | `temperature` | °C (domyślnie `25`; przeliczana na K wewnętrznie) |

> **Uwaga dotycząca konwencji:** implementacja włącza liczbę elektronów `n` do wykładnika (`α·n·f·η`). Klasyczna jednoelektronowa postać Butlera-Volmera pomija `n`; aby ją odzyskać, należy ustawić `n = 1`.

## Równanie Tafela (granica dużych nadpotencjałów)

`Electrochemistry.tafel(overpotential, exchangeCurrent, alpha=0.5, n=2, temperature=25)`

```text
b = (R · T) / (α · n · F)          // nachylenie Tafela, V

i = i0 · exp( η / b )
```

Jednostki identyczne jak w równaniu Butlera-Volmera. Jest to przybliżenie gałęzi anodowej (dla dużych dodatnich wartości `η`).

## Równanie Nernsta

`Electrochemistry.nernst(standardPotential, temperature, n, activity=1)`

```text
E = E0 − ( R · T / (n · F) ) · ln( activity )
```

| Symbol | Argument | Jednostka |
| --- | --- | --- |
| `E0` | `standardPotential` | V (np. względem SHE) |
| `T` | `temperature` | °C (przeliczana na K wewnętrznie) |
| `n` | `n` | liczba przenoszonych elektronów (bezwymiarowa) |
| `activity` | `activity` | bezwymiarowy iloraz reakcji (domyślnie `1`) |

Zwraca potencjał elektrody `E` w **woltach (V)**. Argument `activity` oznacza cały iloraz reakcji (człon aktywności pod logarytmem), a nie osobną parę form utlenionej i zredukowanej.

## Kinetyka Monoda

`MassTransfer.monod(substrate, km)`

```text
μ_factor = S / (Km + S)
```

Zwraca **bezwymiarowy** współczynnik ograniczenia wzrostu w przedziale `[0, 1)`. Parametry `substrate` (`S`) i `km` (stała półnasycenia `Km`) muszą być podane w **tej samej jednostce stężenia** (np. oba w mg/L albo oba w mM); jednostka ulega skróceniu.

### Inhibicja Haldane'a (wariant z inhibicją nadmiarem substratu)

`MassTransfer.haldane(substrate, km, ki)`

```text
factor = S / (Km + S + S² / Ki)
```

`Ki` jest stałą inhibicji w **tej samej jednostce stężenia** co `S` i `Km`. Wynik jest bezwymiarowy.

## Korelacja transportu masy (liczba Sherwooda)

`MassTransfer.sherwood(reynoldsNumber, schmidtNumber)`

```text
Sh = 2 + 0.6 · Re^0.5 · Sc^(1/3)
```

Wszystkie trzy liczby (`Re`, `Sc`, `Sh`) są **bezwymiarowe**. Współczynnik wnikania masy wyznacza się jako `k = Sh · D / L`, gdzie dyfuzyjność `D` wyrażona jest w m²/s, a długość charakterystyczna `L` w m, co daje `k` w m/s.

## Wzrost biofilmu (w stylu modelu Picioreanu)

`Biofilm.growthRate(substrate, maxGrowthRate, ks=5, yieldCoeff=0.6)`

```text
rate = μ_max · Y · ( S / (Ks + S) )
```

- `maxGrowthRate` (`μ_max`) — `1/h` (lub wybrana jednostka odwrotności czasu; przechodzi do wyniku bez zmiany)
- `yieldCoeff` (`Y`) — bezwymiarowy współczynnik wydajności biomasy (domyślnie `0.6`)
- `substrate` (`S`) oraz `ks` (`Ks`) — ta sama jednostka stężenia (domyślnie `Ks = 5`)

`Biofilm.thicknessGrowth(time, initialThickness, growthRate)`:

```text
thickness(t) = thickness0 + growthRate · t · (1 − exp(−t / 24))
```

Stała `24` jest czasem charakterystycznym wyrażonym w **godzinach**, więc `time` powinno być podane w godzinach, a grubość i szybkość wzrostu w spójnych jednostkach długości i długości na czas.

> **[Uwaga audytowa MFC Lab]** Równanie `Biofilm.thicknessGrowth` jest uproszczoną funkcją heurystyczną (nie rozwiązuje równania różniczkowego dyfuzji-reakcji w biofilmie ani równowagi z odrywaniem `detachmentRate`). Ponadto w funkcji `Biofilm.growthRate` iloczyn `μ_max · Y` jest niestandardowy, jeśli `μ_max` jest już maksymalną właściwą szybkością wzrostu biomasy (w klasycznym ujęciu `μ = μ_max · S/(Ks+S)` dotyczy wzrostu biomasy, natomiast zużycie substratu to `μ / Y`). W silniku `src/simulation/` (L1) bilans masy COD i biomasy będzie jawnie rozdzielony zgodnie z [`docs/SCIENCE.md`](../SCIENCE.md).

## Wpływ temperatury i pH

- `TemperatureDependence.arrhenius(temperature, activationEnergy=6000)` — `exp(−Ea·(1/T − 1/T_std))`, gdzie `temperature` podawana jest w °C (przeliczana na K), a `T_std = 298.15 K`.
- `TemperatureDependence.vantHoff(temperature, standardTemp=25, theta=1.08)` — `θ^(T − T_std)`, temperatury w °C.
- `pHDependence.gaussian(pH, optimum=7.0, width=1.0)` — krzywa Gaussa wokół optimum pH, czynnik bezwymiarowy w `(0, 1]`.

> **[Uwaga audytowa MFC Lab — Arrhenius i jednostki]**
> 1. W funkcji `TemperatureDependence.arrhenius` wykładnik pomija stałą gazową `R` (`exp(-activationEnergy * (1/T - 1/T_std))`). Z tego powodu domyślna wartość `6000` odpowiada w rzeczywistości wartości `Ea / R` w kelwinach `[K]` (co odpowiada ok. `Ea ≈ 49.9 kJ/mol`), a nie energii aktywacji `Ea` w `[J/mol]`.
> 2. W `UnitConversions.amperePerM2ToMicroAmperePerCm2` w pliku `.ts` występuje błąd `am2 / 10` zamiast poprawnego `am2 * 100`.
> 3. W pliku `scientific-calculations.ts` znajduje się także `GasTransfer.biogasComposition`, którego współczynniki (`0.35`, `0.6`, stałe progi `75` i `20`) są czysto heurystyczne i nie stanowią modelu bilansu masy.

## Źródło prawdy

Wszystkie powyższe zapisy zostały przepisane z pliku [`vendor/mess-simulations/src/core/scientific-calculations.ts`](../../vendor/mess-simulations/src/core/scientific-calculations.ts). W przypadku rozbieżności lub przy przenoszeniu kodu do `src/simulation/` nadrzędne są wymagania jednostek SI i bilansów opisane w [`docs/SCIENCE.md`](../SCIENCE.md).
