# Model grubości anody w Air-Cathode MFC

> **Status:** specyfikacja naukowo-techniczna / propozycja implementacji. Nie jest jeszcze zaimplementowana ani skalibrowana.  
> **Data:** 2026-12-11  
> **Zakres:** wyłącznie bezmembranowe, jednokomorowe Air-Cathode MFC. Model Dual-Chamber/H-Cell pozostaje poza zakresem tej noty.

## 1. Decyzja w skrócie

Grubość anody musi być parametrem fizycznym modelu, a nie tylko suwakiem zmieniającym geometrię 3D. Nie wolno jednak mnożyć prądu przez grubość ani zakładać, że grubsza anoda zawsze daje większą moc.

Wzrost grubości może zwiększyć objętość porowatego materiału i potencjalną powierzchnię kolonizacji. Jednocześnie wydłuża drogi transportu substratu, jonów i elektronów, a w Air-Cathode MFC wpływa na przestrzenny rozkład tlenu docierającego od katody przez elektrolit. Wynik jest więc zależny od materiału, porowatości, geometrii, rozmieszczenia kolektora, odległości od katody, składu ścieków i rozwoju biofilmu.

**Rekomendacja:** zachować obecny model L1 jako model dobrze wymieszanego reaktora bez predykcji profili przestrzennych, a wpływ grubości rozwijać jako jawny model L2 1D typu porous-electrode / reaction-diffusion. Nie dodawać arbitralnego współczynnika grubości do L1 i nie przedstawiać go jako fizycznej predykcji.

## 2. Audyt aktualnego kodu MFC Lab

Na podstawie aktualnego `main`:

- `SimulationConfig` w `src/simulation/types.ts` nie zawiera pola grubości anody ani parametrów porowatości, krętości lub wewnętrznej powierzchni właściwej w jednostkach objętościowych.
- `electrodeAreaM2` oznacza rzutowaną powierzchnię elektrody [m²].
- `anodeVolumeM3` oznacza objętość roboczą cieczy w komorze anodowej [m³], a nie objętość materiału anody.
- `computeOhmicBreakdown()` uwzględnia ASR anody i powierzchnię elektrody, ale nie grubość anody.
- `evaluateCircuit()` wykorzystuje materiał anody, jego `exchangeCurrentDensityApm2`, `specificSurfaceArea` i współczynniki obróbki powierzchni. Nie ma w nim zależności od grubości ani lokalnych profili stężenia lub potencjału.
- Obecny L1 traktuje biologię reaktora jako dobrze wymieszaną. Nie rozwiązuje transportu wewnątrz porowatej elektrody.
- W ścieżce Air-Cathode wpływ GDL na kinetykę i prąd graniczny jest obecnie reprezentowany stałymi mnożnikami topologii, a nie obliczeniem z grubości, porowatości, wilgotności i nasycenia GDL.

W katalogu `src/data/catalogs/materials.ts` pola `specificSurfaceArea` i `conductivity` nie mają jawnej jednostki w interfejsie TypeScript. Nie wolno używać ich w nowym modelu jako wartości BET [m²/g] lub przewodności [S/m], dopóki jednostki, źródło i znaczenie tych pól nie zostaną potwierdzone i znormalizowane.

**Wniosek:** jeżeli w MFC Lab pojawi się suwak grubości przed dodaniem pola do `SimulationConfig` i równania w silniku, zmiana nie może wpływać na wynik fizyczny. To nie jest problem odświeżania UI — to brak mechanizmu w modelu. L0 również nie powinien reagować na grubość, ponieważ jest wyłącznie analitycznym benchmarkiem obwodu.

### 2.1. Sprzężenie katody z anodą i wpływ na efekt grubości

Katoda nie jest niezależnym dodatkiem do modelu anody. Obie elektrody pracują w jednym obwodzie: ten sam prąd musi przejść przez reakcję anodową, elektrolit i reakcję katodową. Ograniczenie katody może więc ograniczyć prąd całego ogniwa nawet wtedy, gdy anoda ma dużą powierzchnię i wystarczającą ilość substratu.

| Parametr katody | Mechanizm | Znaczenie przy zmianie grubości anody |
|---|---|---|
| Aktywność katalizatora ORR, loading i ECSA | Kinetyka redukcji tlenu i nadpotencjał katodowy | Słaba katoda może ograniczyć korzyść z dodatkowej aktywnej objętości anody |
| Powierzchnia katody względem anody | Gęstość prądu i obciążenie katody | Mała katoda może stać się ograniczeniem mimo dużej anody |
| Grubość, porowatość i krętość GDL | Transport tlenu z powietrza do warstwy katalitycznej | Wyznaczają maksymalny prąd, który katoda może obsłużyć |
| Hydrofobowość i nasycenie wodą GDL | Zalanie porów ogranicza transport gazowego tlenu; zbyt duża hydrofobowość może pogorszyć kontakt jonowy | Może przesunąć ograniczenie z anody na katodę |
| Przewodność katody i kolektora, opór kontaktu | Straty elektronowe i nierównomierny potencjał | Dodatkowa powierzchnia anody nie da proporcjonalnego wzrostu prądu |
| Odległość katoda–anoda i przewodność elektrolitu | Opór jonowy oraz transport rozpuszczonego tlenu | Grubsza anoda może zmniejszyć szczelinę elektrolitu, jeśli rośnie w kierunku katody |
| Warunki po stronie powietrza: ciśnienie parcjalne O₂, wilgotność i przepływ | Warunki brzegowe dostarczania tlenu do GDL | Zmieniają limit prądu katodowego niezależnie od biofilmu na anodzie |

Należy rozdzielić dwa zjawiska:
1. **ORR na katodzie** — tlen jest zużywany elektrochemicznie.
2. **Crossover tlenu do anody** — część tlenu przechodzi do elektrolitu i dociera do anody, gdzie może być zużywana przez procesy tlenowe zamiast wspierać odzysk elektronów.

Crossover nie może być wyprowadzany wyłącznie z aktywności katalizatora ani utożsamiany z prądem ORR. Potrzebny jest osobny bilans tlenu: dopływ z fazy gazowej, zużycie w ORR, transport do elektrolitu i strumień docierający do anody.

**Geometria:** grubość materiału anody La i odległość między aktywnymi powierzchniami elektrod dac to różne parametry. Jeśli grubsza anoda rośnie w kierunku katody, zmniejsza szczelinę elektrolitu i zmienia opór jonowy oraz drogę transportu tlenu. Jeśli rośnie w przeciwnym kierunku, szczelina może pozostać stała. Model musi jawnie określać orientację anody i mierzyć odległość między aktywnymi powierzchniami.

#### Co robi obecny kod — audyt main

Katoda już częściowo wpływa na L1, ale model jest mocno uproszczony:

- Wybrany materiał katody wpływa na katodową gęstość prądu wymiany przez exchangeCurrentDensityApm2 i specificSurfaceArea, a areaSpecificResistanceOhmM2 wchodzi do całkowitego oporu elektrod.
- Dla Air-Cathode silnik mnoży katodowe i0 przez stały cathodeGdlBoost = 1.8. To stała topologii, a nie obliczenie z rzeczywistych właściwości GDL.
- effectiveLimitingApm2 nie jest wyznaczane z parametrów katody: wykorzystuje wspólne limitingCurrentDensityApm2, stały mnożnik topologii 1.45 oraz anode.specificSurfaceArea. Użycie powierzchni właściwej anody do skalowania limitu transportu tlenu po stronie katody jest fizycznie nieuzasadnione i wymaga przebudowy.
- electrodeAreaM2 jest wspólne dla obu elektrod. Nie można niezależnie ustawić powierzchni katody i anody ani zbadać ich stosunku.
- openCircuitVoltageV jest zadane w konfiguracji i korygowane stałą zmianą topologii oraz członem zależnym od substratu. Zmiana materiału katody nie zmienia jawnie równowagowego potencjału ORR.
- Katalog ma pola transferCoefficientAlpha i tafelSlopeMvPerDecade, ale obecna funkcja activationOverpotential() stosuje symetryczne przybliżenie z alfa = 0.5; te dwa pola nie są obecnie wykorzystywane w obliczeniu nadpotencjału.
- Katalog nie opisuje jawnie grubości warstwy katalitycznej, loadingu katalizatora, porowatości/krętości GDL, efektywnej dyfuzji tlenu, hydrofobowości ani stopnia zalania.
- Crossover tlenu jest przybliżony przez oxygenCrossoverFactor separatora bezmembranowego i odległość elektrod. Nie ma obliczanego profilu stężenia tlenu ani strumienia tlenu przy anodzie.

Obecny test pokazujący różnicę między Pt/C i plain carbon potwierdza jedynie, że katalizator wpływa na uproszczoną stratę aktywacyjną. Nie potwierdza poprawności predykcji GDL, limitu tlenowego, pola katody ani crossoveru w rzeczywistym Air-Cathode MFC.

#### Wymagania dla L2: sprzężony model anoda–katoda

1. **Osobna geometria:** anodeAreaM2, cathodeAreaM2, anodeThicknessM, cathodeToAnodeDistanceM; jednoznaczne definicje powierzchni rzutowanej i aktywnej.
2. **Warstwa katalityczna:** loading katalizatora, dostępna powierzchnia/ECSA, kinetyka ORR, parametry transferu ładunku i opór kontaktu. Nie wyprowadzać ECSA bezpośrednio z BET.
3. **GDL:** grubość, porowatość, krętość, efektywna dyfuzja tlenu w fazie gazowej, hydrofobowość/zwilżanie, nasycenie wodą i warunki brzegowe po stronie powietrza.
4. **Katodowy limit transportu tlenu:** wynika z rzeczywistego strumienia tlenu do warstwy katalitycznej. Dla prostego modelu dyfuzyjnego j_lim,O2 = 4 F J_O2, gdzie J_O2 wynika z D_eff,O2, grubości warstwy i warunku stężenia/ciśnienia tlenu. Trzeba użyć właściwej fazy transportu; nie wolno wstawiać stężenia gazowego do równania dla dyfuzji w cieczy.
5. **Crossover:** osobny transport tlenu przez elektrolit od katody w kierunku anody, z profilem C_O2(x) i zużyciem tlenu przez konkurencyjne procesy anodowe.
6. **Wspólny punkt pracy:** prąd musi jednocześnie spełniać ograniczenie dostawy elektronów/substratu po stronie anody, ograniczenie ORR i dostawy tlenu po stronie katody, przewodzenie jonowe/elektronowe oraz równanie obwodu. W uproszczeniu I <= min(I_anode, I_cathode,O2, I_circuit).
7. **Sprzężenie z grubością:** dla każdego La solver ponownie oblicza profile substratu i potencjału w anodzie, profil tlenu w elektrolicie/anodzie, opór jonowy wynikający z rzeczywistej szczeliny oraz wspólny prąd z charakterystyki katodowej. Nie obliczać niezależnie „wydajności anody”, a następnie nie dodawać arbitralnej katodowej kary procentowej.

#### Minimalne testy sprzężenia

- Zmiana katalizatora katody zmienia katodowy nadpotencjał i punkt pracy, ale nie zmienia bezpośrednio biologicznego tempa zużycia ChZT.
- Zmiana GDL (grubość, porowatość, nasycenie wodą) zmienia dostawę tlenu i katodowy limit transportu, a nie tylko stały mnożnik i0.
- Zmiana powierzchni katody przy stałej powierzchni anody zmienia gęstość prądu katodowego i może przesunąć ograniczenie ogniwa.
- Przy katodzie ograniczającej transport tlenu zwiększanie grubości anody powinno dawać coraz mniejszy przyrost prądu zewnętrznego.
- Po poprawie katody wpływ grubości anody może stać się wyraźniejszy, o ile nie ogranicza go transport substratu, przewodnictwo lub crossover.
- Porównanie różnych grubości musi utrzymywać stałą odległość między aktywnymi powierzchniami albo jawnie aktualizować ją zgodnie z geometrią.
- Bilans tlenu musi rozdzielać zużycie ORR od crossoveru i nie może podwójnie obniżać CE za ten sam strumień tlenu.

### 2.2. Zasada konfiguracji katody: wybór materiału najpierw, ręczne parametry tylko w Research Mode

**Decyzja projektowa:** domyślnie użytkownik wybiera materiał i konstrukcję katody, a silnik pobiera przypisane im właściwości z katalogu. Nie powinien ręcznie ustawiać parametrów kinetyki ORR, żeby wykonać zwykły eksperyment. Parametry modelowe pozostają dostępne do nadpisania w osobnym trybie badawczym.

#### A. Co wybiera użytkownik w Standard Experiment

1. **Katalizator / receptura warstwy katalitycznej** — np. Pt/C, MnO₂, Fe–N–C, węgiel aktywny lub plain carbon. Pozycja katalogowa musi opisywać konkretną formulację, a nie tylko ogólną nazwę chemiczną.
2. **Loading katalizatora** [mg/cm²] — ilość katalizatora naniesiona na geometryczną powierzchnię katody. To powinien być jawny parametr eksperymentu, ponieważ ta sama chemia przy innym loadingu może mieć inną dostępną powierzchnię i wydajność.
3. **GDL / warstwa dyfuzyjna** — wybór materiału lub gotowej konfiguracji GDL z katalogu. Jeżeli użytkownik przygotowuje własną elektrodę, może zmienić jej grubość, porowatość lub stopień zwilżenia, o ile dane i model na to pozwalają.
4. **Geometria katody** — rzutowana powierzchnia, liczba stron aktywnych i sposób kontaktu z kolektorem.
5. **Warunki po stronie powietrza** — co najmniej temperatura, ciśnienie parcjalne tlenu i wilgotność, jeżeli są obsługiwane przez dany poziom modelu.

W typowym eksperymencie użytkownik **nie ustawia** bezpośrednio ORR exchange current density, współczynników transferu ładunku, efektywnej dyfuzji tlenu ani ECSA. Są to właściwości wynikające z wybranej formulacji, jej loadingu, architektury warstw i warunków pracy — albo dane nieznane, które trzeba jawnie oznaczyć.

#### B. Co ma pochodzić z katalogu materiałów

Karta konkretnej formulacji katalitycznej powinna zawierać, w miarę dostępności:

- skład, nośnik i metodę przygotowania / identyfikator formulacji;
- zakres loadingu, dla którego istnieją dane;
- zmierzoną aktywność ORR i warunki pomiaru (elektrolit, pH, temperatura, potencjał, metoda i normalizacja);
- parametry kinetyczne potrzebne solverowi, np. i0 lub parametry krzywej kinetycznej, współczynniki transferu i liczbę elektronów, jeśli mechanizm jest uzasadniony;
- ECSA albo metodę jej pomiaru; nie wyprowadzać ECSA automatycznie z BET;
- przewodność / opór warstwy i opór kontaktu, jeżeli zmierzono;
- źródło, niepewność, zakres ważności i status danych.

**Ważne:** nazwa „Pt/C” sama w sobie nie określa jednej wartości i0, ECSA ani krzywej ORR. Różne rozmiary cząstek, nośniki, spoiwa, dyspersja, loading i przygotowanie elektrody mogą dawać różne wyniki. Katalog musi więc rozróżniać konkretną formulację i warunki pomiaru. Jeśli wiarygodnych danych brakuje, pokazać „brak danych” lub wyraźnie oznaczoną wartość ilustracyjną — nigdy pozornie dokładny parametr.

#### C. Jak silnik ma obliczać ORR

ORR **nie jest suwakiem określającym wydajność**. Jest reakcją obliczaną przez silnik z modelu kinetycznego i transportowego. W uproszczeniu:

1. wybór formulacji dostarcza bazowych danych kinetycznych;
2. loading i dostępność powierzchni wyznaczają ilość katalizatora oraz dostępną aktywną powierzchnię, jeżeli istnieją dane do takiego przeliczenia;
3. warunki pracy i lokalne stężenie tlenu określają ograniczenia transportowe;
4. lokalny potencjał / nadpotencjał, temperatura i kinetyka wyznaczają lokalną szybkość ORR;
5. solver łączy charakterystykę katody z anodą, oporami i obciążeniem zewnętrznym, wyznaczając wspólny punkt pracy.

Nie należy zakładać prostego, liniowego przeliczenia loading → ECSA → i0, jeżeli nie ma danych potwierdzających wykorzystanie katalizatora. Jeżeli model używa takiej korelacji, musi być jawnie udokumentowana i skalibrowana. W przeciwnym razie użyć zmierzonych parametrów całej warstwy katalitycznej.

#### D. Co wybiera użytkownik dla GDL i całej konstrukcji

Katalizator i GDL to osobne elementy. Wybór Pt/C nie powinien automatycznie definiować GDL. Katalog GDL / komponentu powinien opisywać:

- materiał i strukturę (np. carbon cloth, carbon paper, carbon felt, warstwa z PTFE);
- grubość i stan kompresji;
- porowatość, krętość i — jeśli znane — efektywną dyfuzję tlenu;
- hydrofobowość / zawartość PTFE i zależność zwilżania od warunków;
- przewodność oraz opór kontaktu;
- dane o nasyceniu wodą lub zalewaniu, jeżeli są dostępne.

Docelowo użytkownik może wybrać gotowy **Cathode Assembly Preset** (katalizator + loading + warstwa katalityczna + GDL/MPL + kolektor), a następnie zmienić wybrane komponenty. Każdy preset musi pokazywać, które właściwości są zmierzone, literaturowe, oszacowane lub ilustracyjne.

#### E. Research Mode — jawne nadpisywanie parametrów

Zaawansowany użytkownik może włączyć ręczne nadpisanie wybranych parametrów, np.:

- ORR exchange current density lub bezpośrednio zmierzonej krzywej ORR;
- współczynników transferu i parametrów modelu kinetycznego;
- ECSA / wykorzystania katalizatora;
- efektywnej dyfuzji tlenu i parametrów transportu w GDL;
- przewodności i oporu kontaktu;
- parametrów zwilżania / nasycenia wodą.

Każde nadpisanie musi:
- zachować wartość katalogową jako punkt odniesienia;
- pokazywać nową wartość, jednostkę, zakres i źródło;
- być oznaczone jako user override / custom;
- wskazywać, czy jest zmierzone, zaczerpnięte z literatury, dopasowane czy hipotetyczne;
- przechodzić walidację jednostek i zakresów;
- być zapisane w manifeście eksperymentu, aby wynik dało się odtworzyć.

Nadpisanie nie może po cichu zmieniać globalnego rekordu materiału w katalogu — dotyczy tylko danego eksperymentu.

#### F. Proponowany podział modelu danych

Nazwy robocze, do dopasowania do istniejących typów projektu:

- CathodeCatalystMaterial — tożsamość formulacji i jej bazowe dane ORR;
- CathodeCatalystLayerConfig — loading, spoiwo, grubość i dostępność katalizatora;
- GasDiffusionLayerMaterial — właściwości materiału GDL;
- CathodeAssemblyPreset — połączenie warstwy katalitycznej, GDL/MPL i kolektora;
- ParameterProvenance — jednostka, źródło, metoda pomiaru, niepewność, zakres i status;
- ExperimentParameterOverride — lokalne nadpisanie wartości tylko dla jednego eksperymentu.

To propozycja kontraktu domenowego, nie stwierdzenie, że te typy już istnieją w kodzie.

#### G. Kryteria akceptacji

- Wybór katalizatora zmienia wynik przez dane przypisane do jego konkretnej formulacji, a nie przez arbitralną premię za nazwę materiału.
- Zmiana loadingu wpływa na obliczenia tylko przez udokumentowany model dostępnej ilości / powierzchni katalizatora lub zmierzoną charakterystykę warstwy.
- Zmiana GDL wpływa na transport tlenu i zalewanie, a nie na wewnętrzną kinetykę katalizatora.
- Zmiana temperatury wpływa na kinetykę i transport zgodnie z przyjętymi zależnościami, nie przez jeden uniwersalny mnożnik.
- ORR jest wynikiem obliczeń i może być pokazana na wykresie polaryzacyjnym; nie jest zwykłym suwakiem.
- Research Mode umożliwia kontrolowane nadpisania z pełnym śladem pochodzenia danych.
- Brak danych jest widoczny i nie jest zastępowany nieoznaczoną wartością domyślną.

## 3. Rozdzielenie pojęć i jednostek

| Wielkość | Symbol | Jednostka SI | Znaczenie |
|---|---:|---:|---|
| Grubość materiału anody | \(L_a\) | m | Fizyczna grubość filcu, tkaniny, pianki lub szczotki po określeniu stanu pomiaru |
| Grubość biofilmu | \(\delta_b\) | m | Warstwa biologiczna na włóknach / powierzchniach anody; nie jest grubością elektrody |
| Rzutowana powierzchnia anody | \(A_{proj}\) | m² | Powierzchnia geometryczna używana do standardowej normalizacji gęstości mocy |
| Objętość materiału anody | \(V_e\) | m³ | Objętość zewnętrznej bryły elektrody, bez mylenia z objętością reaktora |
| Porowatość | \(\varepsilon\) | – | Udział objętości porów w objętości elektrody |
| Porowatość wypełniona cieczą | \(\varepsilon_l\) | – | Udział objętości całej elektrody zajęty przez ciekły elektrolit w porach |
| Wewnętrzna powierzchnia właściwa objętościowa | \(a_s\) | m²/m³ elektrody | Powierzchnia wewnętrzna przypadająca na objętość elektrody |
| Powierzchnia elektrochemicznie dostępna | \(A_{act}\) | m² | Część powierzchni, do której docierają reagenty, elektrolit i aktywny biofilm |
| Krętość transportowa | \(\tau\) | – | Współczynnik wydłużenia / utrudnienia drogi transportu w porach; definicja musi być spójna z użytym równaniem |
| Efektywny współczynnik dyfuzji | \(D_{eff}\) | m²/s | Dyfuzja w strukturze porowatej, nie dyfuzja w wolnym roztworze |
| Efektywna przewodność elektronowa | \(\sigma_{eff}\) | S/m | Przewodzenie elektronów przez szkielet materiału i połączenia |
| Przewodność jonowa elektrolitu w porach | \(\kappa_{eff}\) | S/m | Przewodzenie jonów przez ciekłą fazę w porach |

**Nie utożsamiać:**
- grubości anody z grubością biofilmu;
- BET [m²/g] z \(a_s\) [m²/m³ elektrody];
- powierzchni BET z powierzchnią elektrochemicznie aktywną (ECSA);
- objętości anody z objętością cieczy w reaktorze;
- przewodności materiału litego z efektywną przewodnością całej elektrody porowatej.

Dla arkusza / katalogu materiałowego należy zapisać również, czy grubość jest mierzona na sucho, po zwilżeniu czy pod określonym naciskiem. Filc i szczotka mogą zmieniać wymiary po kompresji.

## 4. Mechanizmy, przez które grubość wpływa na wynik

### 4.1. Większa objętość i potencjalna powierzchnia aktywna

Dla elektrody o stałej rzutowanej powierzchni:

\[
V_e=A_{proj}L_a
\]

Jeśli znamy objętościową wewnętrzną powierzchnię właściwą \(a_s\):

\[
A_{int}=a_sV_e
\]

Nie cała powierzchnia wewnętrzna będzie dostępna dla bakterii i elektrolitu. Należy zatem oddzielić powierzchnię geometryczną od powierzchni dostępnej:

\[
A_{act}=A_{ext}+f_{access}A_{int}
\]

gdzie \(A_{ext}\) oznacza zewnętrzną zwilżaną powierzchnię elektrody, a \(f_{access}\in[0,1]\) jest obliczanym lub kalibrowanym udziałem dostępnej powierzchni wewnętrznej. Powierzchnie zewnętrzne nie mogą być ponownie liczone w \(A_{int}\).

Wartość \(f_{access}\) nie może być arbitralnym mnożnikiem grubości. Powinna wynikać z dostępności substratu, zwilżenia porów, biofilmu, przewodzenia jonowego i elektronowego.

### 4.2. Transport substratu do wnętrza anody

W porach wypełnionych cieczą substrat przemieszcza się przez dyfuzję, a w elektrodzie przepływowej również przez konwekcję. Pierwsza wersja L2 może przyjąć dyfuzję w 1D i jasno opisać warunki brzegowe.

Jedna z możliwych relacji dla efektywnej dyfuzji:

\[
D_{eff,S}=D_{S}\frac{\varepsilon_l}{\tau_S}
\]

To relacja konstrukcyjna, nie uniwersalne prawo dla każdego filcu. Jeżeli dostępne są pomiary \(D_{eff}\), należy użyć ich zamiast wyprowadzania wartości z niezweryfikowanej korelacji porowatości.

Bilans substratu w porowatej anodzie, przy stężeniu \(S\) odniesionym do objętości ciekłej fazy w porach:

\[
\varepsilon_l\frac{\partial S}{\partial t}
=
\frac{\partial}{\partial x}
\left(D_{eff,S}\frac{\partial S}{\partial x}\right)
-r'''_{COD}
\]

Przykładowa lokalna szybkość zużycia biodegradowalnego ChZT:

\[
r'''_{COD}
=
q_{max}X_{act}
\frac{S}{K_S+S}
f_Tf_{pH}
\]

W tej definicji \(X_{act}\) jest aktywną biomasą odniesioną do objętości całej elektrody, a \(r'''_{COD}\) ma jednostkę kg COD-eq/(m³ elektrody·s). Wartości \(q_{max}\), \(K_S\), \(X_{act}\), \(f_T\) i \(f_{pH}\) muszą mieć jawne źródło lub status kalibracji.

Przy większym \(L_a\) rośnie objętość potencjalnie aktywna, ale mogą powstać gradienty stężenia. Głębokie obszary nie mogą być automatycznie uznane za aktywne.

### 4.3. Tlen docierający od katody powietrznej

W Air-Cathode MFC tlen pochodzi z powietrza po stronie katody, ale anoda jest zanurzona w elektrolicie. Nie wolno więc narzucać stężenia tlenu w porach anody równego stężeniu tlenu w powietrzu.

Stężenie tlenu przy anodzie powinno wynikać z transportu przez katodę, elektrolit i przestrzeń pomiędzy elektrodami albo być zadanym, zmierzonym warunkiem brzegowym. W kolejnej iteracji można rozwiązać osobny profil tlenu w cieczy i porach anody:

\[
\varepsilon_l\frac{\partial C_{O_2}}{\partial t}
=
\frac{\partial}{\partial x}
\left(D_{eff,O_2}\frac{\partial C_{O_2}}{\partial x}\right)
-r'''_{O_2}
\]

Zużycie tlenu przez konkurencyjne procesy tlenowe powinno być ujęte jako alternatywny odbiornik równoważników elektronowych. Nie należy po prostu nakładać drugiej, arbitralnej kary na CE, jeśli ten sam efekt został już uwzględniony w bilansie substratu / elektronów.

Grubsza anoda może tworzyć głębsze obszary o mniejszym stężeniu tlenu, lecz skala tego efektu zależy od odległości od katody, transportu tlenu, porowatości i szybkości jego zużycia.

### 4.4. Przewodzenie elektronów i położenie kolektora

Grubość może zmieniać opór przewodzenia, ale nie wolno automatycznie zakładać, że opór zawsze rośnie liniowo z grubością. Zależy to od kierunku przepływu prądu, geometrii włókien, kompresji, przewodności efektywnej i miejsca kontaktu z kolektorem.

Dla prostego przypadku, w którym prąd rzeczywiście płynie przez grubość elektrody:

\[
R_e=\frac{L_a}{\sigma_{eff}A_{cond}}
\]

To równanie nie jest właściwe bez zmian dla kolektora stykającego się z jedną krawędzią, jednej powierzchni lub wielu punktów elektrody. Model musi znać geometrię kontaktu oraz efektywną przewodność w odpowiednim kierunku (np. przez grubość vs w płaszczyźnie).

Należy rozdzielić:
- opór szkieletu węglowego;
- opór kontaktu włókno–kolektor;
- opór kontaktu elektroda–zacisk;
- przewodzenie elektronowe w biofilmie, jeśli zostanie włączone do L2.

### 4.5. Biofilm to osobny wymiar

Grubość biofilmu \(\delta_b\) nie może być automatycznie ustawiana na wartość grubości anody. Biofilm może rosnąć na włóknach wewnętrznych i zewnętrznych, a jego aktywna część zależy od dostępności substratu, potencjału i przewodności.

Model biofilmu powinien odróżniać co najmniej:
- aktywną biomasę;
- biomasę nieaktywną / obumarłą;
- dyfuzję substratu;
- przewodność elektronową biofilmu;
- przyrost, odrywanie i wymywanie, jeżeli są modelowane.

## 5. Docelowy model matematyczny L2 (1D)

### 5.1. Geometria i warunki brzegowe

Oś \(x\) przebiega przez grubość anody. Model musi znać, czy obie strony elektrody są zwilżane i dostępne dla substratu, czy jedna strona jest zasłonięta / przylega do podłoża oraz gdzie znajduje się kolektor prądowy.

- Dwie odsłonięte powierzchnie: warunki transportu na obu końcach domeny; charakterystyczna droga dyfuzji może wynosić około \(L_a/2\) dla symetrycznej geometrii.
- Jedna odsłonięta powierzchnia i nieprzepuszczalne podparcie: warunek strumienia zerowego na podparciu; charakterystyczna droga transportu może wynosić \(L_a\).
- Szczotka grafitowa, elektroda przepływowa i filc skompresowany wymagają odpowiedniej geometrii; nie wolno używać jednej korekty dla wszystkich.

### 5.2. Lokalna elektrochemia i rozkład potencjału

W modelu porous-electrode lokalna gęstość prądu Faradajowskiego \(j_F(x)\) jest określona na jednostkę powierzchni aktywnej. Lokalny prąd całej elektrody jest całką po powierzchni aktywnej:

\[
I_F=\int_{V_e}a_{s,act}(x)j_F(x)\,dV
+\int_{A_{ext}}j_{F,ext}\,dA
\]

Lokalny nadpotencjał:

\[
\eta(x)=\phi_s(x)-\phi_l(x)-E_{eq}(x)
\]

Przykładowe równania przewodzenia w 1D, przy jawnie ustalonej konwencji znaków:

\[
\frac{d}{dx}\left(\sigma_{eff}\frac{d\phi_s}{dx}\right)
+a_{s,act}j_F=0
\]

\[
\frac{d}{dx}\left(\kappa_{eff}\frac{d\phi_l}{dx}\right)
-a_{s,act}j_F=0
\]

Lokalną kinetykę można opisać równaniem Butlera–Volmera, jeżeli parametry i mechanizm transferu elektronów są określone:

\[
j_F=i_{0,eff}
\left[
\exp\left(\frac{\alpha_a n_{eff}F\eta}{RT}\right)
-
\exp\left(-\frac{\alpha_c n_{eff}F\eta}{RT}\right)
\right]
\]

Nie należy bez uzasadnienia przyjmować jednego uniwersalnego \(n_{eff}\), \(i_0\) lub współczynników transferu dla wszystkich biofilmów i materiałów. Parametry muszą być przypisane do konkretnego mechanizmu / materiału i kalibrowane w zakresie, w którym model jest stosowany.

### 5.3. Sprzężenie z całym ogniwem

Prąd z anody nie jest automatycznie prądem zewnętrznym. Musi spełniać jednocześnie:
- bilans równoważników elektronowych z utlenianego ChZT;
- ograniczenia transportu substratu i tlenu;
- przewodzenie elektronów i jonów;
- kinetykę katodowej ORR oraz dostępność tlenu w katodzie;
- równanie obwodu zewnętrznego i zadany opór.

Należy unikać podwójnego liczenia strat i podwójnego nakładania CE. CE ma wynikać z jasno określonego bilansu ładunku i zużytego ChZT, a nie z kilku niezależnych mnożników opisujących ten sam proces.

### 5.4. Rozwiązanie numeryczne

Rekomendowany pierwszy solver:
- jednowymiarowa metoda objętości skończonych (finite volume) w czystym TypeScript / Float64;
- siatka przez grubość anody, początkowo np. 16–32 komórki, a następnie test zbieżności dla 64 i większej liczby;
- deterministyczne rozwiązanie profili transportu i potencjału;
- sprzężenie z aktualnym bilansem L1 i solwerem punktu pracy;
- raportowanie braku zbieżności, ujemnych stężeń lub naruszenia bilansów zamiast ukrywania ich przez clipping.

Jeżeli profile lokalne są traktowane jako quasi-ustalone w każdej chwili symulacji, trzeba uzasadnić to porównaniem skal czasowych. W przeciwnym razie należy integrować ich dynamikę. Nie zakładać quasi-stanu wyłącznie dla wygody implementacji.

## 6. Oczekiwany wpływ grubości — bez założenia monotoniczności

| Reżim | Oczekiwana odpowiedź na wzrost \(L_a\) | Mechanizm dominujący |
|---|---|---|
| Elektroda cienka, dobra dostępność substratu | Możliwy wzrost prądu i mocy | Większa objętość i dostępna powierzchnia |
| Elektroda grubsza, transport nadal wystarczający | Wzrost może zwalniać | Coraz mniejszy przyrost użytecznej powierzchni |
| Silne ograniczenie dyfuzji substratu | Plateau lub spadek wykorzystania wnętrza | Gradient substratu |
| Niska przewodność / niekorzystny kolektor | Plateau lub spadek | Gradient potencjału i straty elektronowe |
| Duży crossover tlenu | Korzyść z grubości zależna od profilu tlenu | Konkurencyjne oddychanie tlenowe i anoksja w głębi |
| Nadmierny biofilm / mała porowatość | Możliwy spadek | Zablokowane pory i transport |

**Nie ustanawiać uniwersalnego optimum grubości.** Optimum, jeśli występuje, musi wynikać z konkretnego materiału, kolektora, porowatości, geometrii, ścieków i warunków pracy.

## 7. Parametry i pochodzenie danych

Proponowane pola konfiguracji / katalogu (nazwy robocze):

| Pole | Jednostka | Zasada |
|---|---|---|
| `anodeThicknessM` | m | Mierzona grubość w określonym stanie kompresji / zwilżenia |
| `anodePorosity` | – | Dane producenta lub pomiar |
| `anodeTortuosity` | – | Pomiar / literatura / jawnie oznaczona estymacja |
| `anodeInternalAreaM2PerM3` | m²/m³ | Wewnętrzna powierzchnia na objętość elektrody; nie BET bez konwersji |
| `anodeEffectiveDiffusivityFactor` | – | Tylko jeśli używany jest jawny, udokumentowany model korelacyjny |
| `anodeEffectiveElectronicConductivitySPerM` | S/m | Preferować pomiar w odpowiednim kierunku i stanie kompresji |
| `anodeBiofilmThicknessM` | m | Osobny parametr / stan modelu biofilmu |
| `anodeCollectorGeometry` | enum | Np. `edge`, `single-face`, `through-plane`, `distributed` |
| `anodeWettedFraction` | – | Pomiar lub wynik modelu zwilżania, nie swobodny mnożnik |

Każdy parametr musi mieć `provenanceStatus` (`illustrative`, `literature`, `calibrated`), źródło, zakres ważności, jednostkę, niepewność i opis sposobu pomiaru. Jeśli materiał nie ma wiarygodnych danych, UI powinien pokazać brak danych / wartość ilustracyjną, a nie udawać dokładność.

Nie dodawać wszystkich pól jako równorzędnych suwaków. Podstawowe sterowanie użytkownika: grubość, wybór materiału, porowatość (jeśli znana) i geometria kolektora. Parametry zaawansowane powinny być widoczne w Research Lab, z pochodzeniem i ostrzeżeniami.

## 8. Wizualizacja 3D i wykresy

Scena Three.js ma pokazywać ten sam stan, który obliczył solver:
- fizyczną grubość i przekrój porowatej anody;
- włókna / strukturę porów na poziomie szczegółowości zależnym od skali kamery;
- biofilm jako osobną warstwę / pokrycie, nie jako zmianę grubości elektrody;
- profile \(S(x)\), \(C_{O_2}(x)\), \(\phi_s(x)\), \(\phi_l(x)\) i lokalnej gęstości prądu tylko wtedy, gdy są zwrócone przez solver;
- legendę z jednostkami i skalą głębokości w mm;
- punkt / obszary ograniczone transportem, jeżeli wynikają z obliczeń.

Nie renderować wymyślonych gradientów, cząsteczek ani aktywności bakterii. Gdy model L1 nie ma profili przestrzennych, pokazywać schemat bez oznaczania go jako wynik symulacji.

Wyniki należy raportować co najmniej jako:
- prąd całkowity [A];
- napięcie [V];
- moc całkowitą [W];
- gęstość prądu i mocy względem rzutowanej powierzchni anody;
- opcjonalnie moc na objętość elektrody i na ECSA, wyraźnie oznaczone inną normalizacją.

Nie normalizować domyślnie przez powierzchnię wewnętrzną i nie porównywać różnych definicji powierzchni bez ostrzeżenia.

## 9. Plan walidacji i testy

### Testy numeryczne / fizyczne
1. Zmiana grubości w L2 musi zmienić geometrię domeny, objętość elektrody i profil transportu.
2. Przy wysokiej dyfuzji i przewodności profil powinien zbliżać się do jednorodnego, a ograniczenie transportowe słabnąć.
3. Przy niskiej dyfuzji głębsze warstwy powinny wykazywać mniejszą dostępność substratu.
4. Przy dużym crossover tlenu lokalny profil tlenu i udział konkurencyjnego zużycia elektronów powinny zmieniać się zgodnie z bilansem.
5. Przy niskiej przewodności powinien pojawiać się gradient potencjału / dodatkowa strata zgodna z geometrią kolektora.
6. Prąd nie może przekraczać limitu równoważników elektronowych wynikającego z zużycia ChZT.
7. Bilans masy ChZT, ładunku i napięcia musi mieścić się w zadanych tolerancjach.
8. Wyniki powinny być zbieżne przy zagęszczaniu siatki (np. 16 → 32 → 64 komórki).
9. L0 pozostaje niezmienny i nie pokazuje wpływu grubości; L1 nie może deklarować fizycznego wpływu grubości, dopóki nie zostanie rozszerzony.
10. Test UI/worker: zmiana grubości musi trafić do konfiguracji, manifestu, workera, wyniku i geometrii 3D; nie może istnieć stan, w którym zmienia się tylko etykieta.

Nie wymagać, aby moc zawsze rosła lub zawsze malała wraz z grubością. Testować poprawne mechanizmy i granice, nie z góry założony kierunek wyniku.

### Testy eksperymentalne
Porównywać elektrody o różnych grubościach przy niezmienionych: rzutowanej powierzchni, materiale, obróbce, kolektorze (lub jawnie opisanej różnicy), inokulum, substracie, pH, temperaturze, objętości reaktora, katodzie/GDL, odległości elektrod i protokole obciążenia. Rejestrować:
- rzeczywistą grubość przed i po zwilżeniu / kompresji;
- porowatość i metodę jej pomiaru;
- przewodność elektrody w określonym kierunku;
- powierzchnię wewnętrzną i metodę pomiaru;
- geometrię i kontakt kolektora;
- krzywe polaryzacyjne i mocy;
- ChZT na wejściu/wyjściu, CE i czas pracy;
- przewodność elektrolitu, pH i temperaturę;
- stężenie tlenu przy anodzie, jeśli jest mierzone.

Podział danych na kalibracyjne i niezależny zbiór walidacyjny jest obowiązkowy. Dopasowanie do jednego zestawu krzywych nie potwierdza predykcji dla innych materiałów lub ścieków.

## 10. Literatura i dane porównawcze

1. Ahn, Y. & Logan, B. E. (2013). *Altering Anode Thickness to Improve Power Production in Microbial Fuel Cells with Different Electrode Distances*. Energy & Fuels, 27(1), 271–276. [https://doi.org/10.1021/ef3015553](https://doi.org/10.1021/ef3015553). W badaniu filc węglowy o grubości 0,32; 0,64 i 1,27 cm osiągał odpowiednio 604, 764 i 1048 mW/m² w układzie z elektrodami oddalonymi o 4 cm. W konfiguracji separator-electrode assembly (SEA) korzyść z grubości była znacznie mniejsza; maksimum wynosiło 689 mW/m². To dowód na zależność od geometrii i crossover tlenu, a nie uniwersalna krzywa kalibracyjna.
2. Marcus, A. K., Torres, C. I. & Rittmann, B. E. (2007). *Conduction-based modeling of the biofilm anode of a microbial fuel cell*. Biotechnology and Bioengineering, 98(6), 1171–1182. [https://doi.org/10.1002/bit.21533](https://doi.org/10.1002/bit.21533). Model 1D łączy transport donora elektronów, lokalny potencjał i przewodność biofilmu; pokazuje współograniczenie transportem substratu i potencjałem.
3. Picioreanu, C. et al. (2007). *A computational model for biofilm-based microbial fuel cells*. Water Research, 41(13), 2921–2940. [https://doi.org/10.1016/j.watres.2007.04.009](https://doi.org/10.1016/j.watres.2007.04.009). Model wielu populacji i związków rozpuszczonych, z transportem w biofilmie oraz analizą warunków pracy.
4. Logan, B. E. et al. (2006). *Microbial Fuel Cells: Methodology and Technology*. Environmental Science & Technology. [https://doi.org/10.1021/es0605016](https://doi.org/10.1021/es0605016). Metodyka MFC, polaryzacja, normalizacja mocy i CE.

## 11. Etapy implementacji

**Etap A — kontrakt danych i audyt katalogu**
- Dodać jawne jednostki i pochodzenie właściwości materiałów.
- Ustalić definicję grubości (stan suchy / mokry / skompresowany), porowatości i powierzchni.
- Dodać parametry do schematu eksperymentu dopiero z walidacją i migracją manifestu.
- Rozdzielić objętość cieczy od objętości anody.

**Etap B — geometria i diagnostyka**
- Parametryczna geometria 3D grubości anody.
- Testy, że UI → config → worker → manifest → scena są zsynchronizowane.
- Do czasu wdrożenia L2 oznaczyć grubość jako parametr geometryczny, nie wpływający na predykcję L1.

**Etap C — solver L2 1D**
- Reakcja–dyfuzja substratu i tlenu.
- Aktywna powierzchnia i lokalny biofilm.
- Przewodzenie elektronowe / jonowe i warunki kolektora.
- Sprzężenie z katodą ORR i obwodem zewnętrznym.
- Jawne bilanse, status zbieżności i test siatki.

**Etap D — walidacja i interfejs**
- Reprodukcja opublikowanych danych przy zgodnej geometrii i normalizacji.
- Walidacja na niezależnych danych.
- Dopiero potem udostępnić grubość jako parametr predykcyjny w Research Lab i wizualizować profile z solvera.

## 12. Kryterium ukończenia

Parametr grubości anody jest gotowy dopiero wtedy, gdy:
- ma jednoznaczną definicję i jednostkę;
- zmienia domenę fizyczną i odpowiednie równania;
- jego wpływ przechodzi przez solver, worker, manifest, wykresy i scenę;
- odpowiedź nie jest z góry wymuszona monotoniczna;
- model przechodzi testy bilansów, granic i zbieżności;
- ma udokumentowane źródła, zakres stosowalności i status walidacji.

Do tego czasu nie nazywać wpływu grubości na wynik „zwalidowaną predykcją”.
