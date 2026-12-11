# Model biologiczny: mikroorganizmy, biofilm i konsorcja mieszane

**Status:** specyfikacja koncepcyjna i wymagania dla przyszłego modelu. Dokument nie oznacza, że opisane mechanizmy są już zaimplementowane lub zwalidowane eksperymentalnie. Aktualny stan implementacji opisano w sekcji 2. Nadrzędne pozostają poziomy wierności i zasady walidacji z dokumentu [SCIENCE.md](../SCIENCE.md).

## 1. Cel

Mikrobiologia powinna być pełnoprawną częścią MFC Lab, a nie dekoracyjną listą wyboru ani pojedynczym, niewyjaśnionym mnożnikiem. Model biologiczny powinien opisywać, jak inokulum przetwarza biodegradowalny substrat na biomasę, metabolity i równoważniki elektronowe, jaka część tych elektronów trafia do anody oraz jak ich dostępność ogranicza elektryczny punkt pracy ogniwa.

Trzeba rozdzielić trzy różne zagadnienia:

1. **Przetwarzanie substratu:** jak szybko i jakimi szlakami zużywany jest biodegradowalny ChZT?
2. **Aktywność elektrogenna:** jaka część dostępnych równoważników elektronowych może zostać przekazana do anody i z jaką szybkością/mechanizmem?
3. **Biofilm i oddziaływanie z reaktorem:** jak adhezja, struktura biofilmu, transport, pH, temperatura, przenikanie tlenu i właściwości elektrody wpływają na aktywną populację?

Te wielkości są ze sobą powiązane, ale nie są tym samym. Wysokie usuwanie ChZT nie oznacza automatycznie wysokiego prądu. Klasyfikacja „silnie elektrogenne” sama w sobie nie określa szybkości wzrostu, gęstości prądu ani sprawności kulombowskiej.

## 2. Aktualna implementacja (L1) — istotne ograniczenia

Obecny kod już łączy wybór mikroorganizmu z symulacją L1:

- `microbeId` wskazuje wpis w `src/data/catalogs/microbes.ts`; katalog jest dostępny w panelu Research.
- Optymalna temperatura i pH danego organizmu są wykorzystywane do obliczania uproszczonych współczynników aktywności. Wyjście poza zakres temperatury lub pH generuje ostrzeżenie.
- `activityMultiplier` skaluje modelowaną szybkość zużywania ChZT.
- `ceBonus` skaluje górny limit efektywnej sprawności kulombowskiej, a przez to ograniczenie podaży elektronów.
- Wynikające z tego zużycie ChZT i ograniczenie podaży elektronów mogą wpływać na symulowany prąd i moc w L1.

Jest to jednak uproszczone, ilustracyjne odwzorowanie, a nie skalibrowany model konkretnych szczepów:

- `activityMultiplier` i `ceBonus` są jawnie oznaczone w katalogu jako wartości ilustracyjne.
- Wydajność wzrostu, obumieranie i pojemność środowiska są obecnie globalnymi parametrami konfiguracji, a nie kompletnym profilem kinetycznym konkretnego organizmu.
- Etykiety EET, takie jak `eetMechanism` i `electrogenStrength`, są opisem katalogowym. Silnik nie rozwiązuje jeszcze odrębnej kinetyki transferu bezpośredniego, mediowanego ani z udziałem struktur przewodzących.
- Tworzenie biofilmu, adhezja, grubość, gradienty wewnętrzne, konkurencja gatunków i interakcje syntroficzne nie są modelowane mechanistycznie.
- L0 jest elektrycznym modelem zastępczym i nie uwzględnia wpływu mikroorganizmów.

Zmiana mikroorganizmu może więc już dziś zmienić wyniki L1, ale wielkości tych zmian i rankingu organizmów nie wolno interpretować jako naukowo skalibrowanego porównania szczepów. Interfejs musi jasno pokazywać poziom wierności modelu i pochodzenie parametrów.

Kod źródłowy: [katalog mikroorganizmów](../../src/data/catalogs/microbes.ts), [silnik symulacji](../../src/simulation/engine.ts), [panel Research](../../src/features/research/ResearchPanel.tsx).

## 3. Dwa tryby inokulum

Produkt powinien obsługiwać dwa wyraźnie rozdzielone tryby eksperymentu.

### 3.1. Pure Culture — czysta kultura

Użytkownik wybiera konkretny organizm i, jeśli to wiadomo, szczep. Wybrany wpis katalogowy dostarcza zestaw parametrów biologicznych. Sama nazwa gatunku bez identyfikatora szczepu nie może sugerować dokładności na poziomie szczepu.

Profil czystej kultury powinien stopniowo obejmować:

- identyfikację taksonomiczną i oznaczenie szczepu;
- substraty, których wykorzystanie potwierdzono, oraz istotne szlaki metaboliczne;
- klasyfikację EET: cytochromy błony zewnętrznej, struktury przewodzące, transfer mediowany lub inny mechanizm poparty dowodami;
- maksymalną szybkość wzrostu właściwego i stałą półnasycenia substratem, jeśli są zmierzone;
- wydajność biomasy, parametry obumierania/utrzymania i odrywania;
- krzywe odpowiedzi na temperaturę i pH wraz z zakresem stosowalności;
- tolerancję/wrażliwość na tlen oraz istotne alternatywne akceptory elektronów;
- właściwości adhezji i tworzenia biofilmu, ale tylko wtedy, gdy są poparte danymi;
- specyficzne dla organizmu parametry kinetyki EET i zakres potencjałów, tylko gdy zostały zmierzone lub wiarygodnie udokumentowane.

Nie należy wyprowadzać wszystkich tych wartości wyłącznie z taksonomii ani z jakościowej etykiety, np. „silnie elektrogenne”.

### 3.2. Mixed Consortium — konsorcjum mieszane

W rzeczywistych MFC zasilanych ściekami zwykle występują społeczności mikroorganizmów, a nie jeden wyizolowany elektrogen. Tryb konsorcjum musi to jawnie odzwierciedlać.

Użytkownik powinien móc wybrać udokumentowane konsorcjum referencyjne albo zdefiniować skład z grup funkcjonalnych. Przykładowe grupy:

- organizmy hydrolityczne i fermentacyjne, które zwiększają dostępność złożonej materii organicznej i wytwarzają produkty pośrednie fermentacji;
- organizmy elektrogenne przekazujące elektrony do anody;
- partnerzy syntroficzni wymieniający metabolity z innymi grupami;
- organizmy konkurujące, wykorzystujące alternatywne akceptory elektronów lub szlaki — jeśli jest to istotne dla danego reaktora i substratu.

Model nie może zakładać, że każda grupa występuje w każdych ściekach. Skład i funkcje grup muszą wynikać z danych albo być jawnie oznaczonym założeniem ilustracyjnym.

Dla konsorcjum trzeba zapisać podstawę określenia składu (np. początkowy udział biomasy, wskaźnik liczebności lub skalibrowany udział inokulum), źródło, niepewność i informację, czy udziały zostały zmierzone. Nie wolno po prostu uśrednić mnożników kilku gatunków i nazwać tego modelem społeczności. Wiarygodny model konsorcjum musi uwzględniać co najmniej podział substratu i konkurencję; wyższy poziom wierności powinien obejmować interakcje, cross-feeding i zmiany składu społeczności.

Obecny preset „Mixed Wastewater Consortium” jest użytecznym punktem odniesienia, ale musi pozostać opisany jako konsorcjum mieszane, a nie pojedynczy mikroorganizm.

## 4. Sprzężenie biologii, elektrochemii i materiałów

Docelowy łańcuch przyczynowy:

`dopływ / biodegradowalny ChZT → przetwarzanie substratu i metabolity → aktywna biomasa anodowa i biofilm → EET do anody → podaż elektronów → obwód zewnętrzny`

Punkt pracy elektrycznej jest jednocześnie ograniczany przez katodę i pozostałe elementy ogniwa:

- **Biologia anody** określa przetwarzanie substratu, aktywną biomasę i biologiczną podaż elektronów dostępną dla elektrody.
- **Materiał anody i modyfikacja powierzchni** wpływają na adhezję, dostępną powierzchnię, biokompatybilność i warunki transferu ładunku. Nie zastępują kinetyki biologicznej organizmu.
- **ORR na katodzie** jest odrębnym procesem elektrochemicznym. Jej kinetyka, loading katalizatora, warstwa dyfuzyjna, transport tlenu i powierzchnia katody powinny wynikać z wybranej konfiguracji/materiału katody, a nie z listy mikroorganizmów.
- **Transport w reaktorze i warunki pracy** (temperatura, pH, przepływ, odstęp elektrod, przenikanie tlenu i przewodność) sprzęgają podsystem biologiczny i elektrochemiczny.

Solver powinien znaleźć jeden fizycznie spójny punkt pracy ogniwa. Nie może obliczać niezależnego prądu biologicznego, a następnie dodawać do niego niepowiązanego prądu katody. Przenikanie tlenu do anody, redukcja tlenu na katodzie i zużycie tlenu przez mikroorganizmy muszą być reprezentowane jako odrębne ścieżki, aby uniknąć podwójnego liczenia.

## 5. Interfejs: najpierw katalog, potem symulacja

Domyślny przepływ powinien wyglądać następująco: **wybór organizmu lub konsorcjum → wczytanie udokumentowanego profilu parametrów → symulacja**.

- W zwykłym trybie Research użytkownik wybiera nazwaną czystą kulturę/szczep albo zdefiniowane konsorcjum. Wybór wczytuje właściwości biologiczne i ich pochodzenie.
- Nie należy wystawiać każdego wewnętrznego parametru kinetycznego jako niewyjaśnionego, uniwersalnego suwaka. Parametry takie jak `mu_max`, `K_s`, stałe szybkości EET i zakresy potencjałów powinny wynikać z profilu.
- Zaawansowany tryb Research/Calibration może pozwalać na nadpisania parametrów dla konkretnego eksperymentu. Każde nadpisanie musi pokazywać jednostkę, zakres, niepewność, źródło i status pochodzenia; nie może po cichu zastępować wartości bazowej w katalogu.
- Parametry biologiczne muszą być oddzielone od materiału anody, katalizatora/ORR katody i geometrii reaktora.
- Interfejs powinien krótko wyjaśniać, dlaczego wybrane inokulum może zachowywać się inaczej, oraz ostrzegać, gdy temperatura, pH, substrat lub warunki tlenowe wykraczają poza udokumentowaną domenę.
- Należy umożliwić porównywanie inokulów w identycznych warunkach reaktora, zasilania, elektrod i pracy (porównanie A/B).

Proponowana ścieżka: **typ inokulum → organizm/konsorcjum → zgodność substratu → kontrola warunków pracy → pochodzenie parametrów → uruchomienie eksperymentu**.

## 6. Rozwój modelu

Implementacja powinna pozostać zgodna z poziomami wierności z [SCIENCE.md](../SCIENCE.md):

### L1 — uproszczona odpowiedź biologiczna

Zachować bilans substratu i biomasy w modelu dobrze wymieszanym, ale z czasem zastępować arbitralne, uniwersalne mnożniki parametrami profilu organizmu o jawnym pochodzeniu. Obecny prosty model może pozostać ilustracyjnym wariantem zastępczym, dopóki dane nie uzasadnią lepszego. Należy wyraźnie rozdzielić pobór substratu od części równoważników elektronowych odzyskiwanych na anodzie.

### L2 — przestrzenny biofilm i EET

Wprowadzić jednowymiarowy model biofilmu/porowatej anody z transportem substratu i tlenu, biomasą aktywną/nieaktywną, wzrostem i odrywaniem biofilmu, lokalnym pH lub jawnym założeniem narzuconego pH oraz opisem EET/transferu ładunku odpowiednim dla wybranego organizmu. Model powinien rozwiązywać gradienty wewnętrzne i dostępną powierzchnię elektrody zamiast stosować jeden globalny mnożnik biofilmu.

### L3 — sprzężenie z transportem w reaktorze

Sprzęgnąć model biologiczny i elektrochemiczny z uzasadnionymi polami transportowymi oraz geometrią reaktora. Dodawać złożoność tylko wtedy, gdy warunki brzegowe i dane walidacyjne ją uzasadniają.

### L4 — społeczności mieszane i złożone substraty

Wprowadzić wiele grup funkcjonalnych, konkurencję, cross-feeding, alternatywne ścieżki zużycia elektronów i dynamiczny skład społeczności. Liczbę grup i parametrów interakcji ograniczyć do wartości możliwych do identyfikacji lub przypisania im uzasadnionych rozkładów a priori.

Nie należy od razu przechodzić do wysokowymiarowego modelu społeczności z dziesiątkami niezidentyfikowanych parametrów.

## 7. Pochodzenie danych i zasady parametrów

Każdy organizm, szczep, konsorcjum i parametr musi mieć udokumentowane pochodzenie. Minimalny zestaw informacji:

- cytowanie źródła/DOI lub identyfikator zbioru danych;
- identyfikacja organizmu i szczepu albo jawna definicja konsorcjum;
- nazwa parametru, wartość, jednostka SI, niepewność/zakres i warunki eksperymentu;
- status pochodzenia: `illustrative`, `literature` lub `calibrated`;
- zakres stosowalności: substrat, temperatura, pH, reaktor i elektrody;
- informacja, czy wartość jest bezpośrednio zmierzona, dopasowana, wywnioskowana czy założona.

Zasady:

1. Nie wymyślać wartości kinetycznych dla organizmów, aby katalog wyglądał na kompletny.
2. Brakujące wartości pozostają nieznane; nie należy po cichu zastępować ich pozornie precyzyjnymi domyślnymi liczbami.
3. Nie przeliczać bezpośrednio jakościowych etykiet siły elektrogennej na mnożniki prądu bez udokumentowanego modelu i kalibracji.
4. Nie utożsamiać usuwania ChZT z odzyskiem elektronów ani ze sprawnością kulombowską.
5. Nie traktować optimum wzrostu jako ostrej granicy włączenia/wyłączenia. Stosować oparte na danych krzywe odpowiedzi i osobno raportować zakres stosowalności.
6. Oddzielać dowody dotyczące konkretnego szczepu od danych na poziomie gatunku lub całej społeczności.
7. Wszystkie profile demonstracyjne i wyniki oznaczać jako ilustracyjne do czasu kalibracji na odpowiednich danych eksperymentalnych.

## 8. Dane eksperymentalne potrzebne do kalibracji

Przydatny zbiór kalibracyjny powinien, jeśli to możliwe, obejmować:

- identyfikację inokulum, szczepu lub charakterystykę społeczności oraz protokół aklimatyzacji;
- skład substratu/zasilania, biodegradowalny ChZT i stężenie;
- topologię reaktora, objętość, materiał elektrod, konwencję powierzchni geometrycznej i dostępnej, odstęp oraz szczegóły membrany/GDL;
- temperaturę, pH, przewodność, przepływ/HRT i warunki tlenowe;
- protokół obciążenia/oporu zewnętrznego i czas stabilizacji;
- szeregi czasowe napięcia/prądu, krzywe polaryzacji i mocy;
- pomiary ChZT oraz informacje o przepływie masy dla pracy okresowej lub ciągłej;
- obserwacje biomasy/biofilmu, a dla modeli społeczności — pomiary liczebności/składu;
- liczbę powtórzeń, niepewność pomiarową i odpowiednie eksperymenty kontrolne.

Dopasowywać należy wyłącznie parametry identyfikowalne na podstawie dostępnych pomiarów. Sama krzywa polaryzacyjna nie waliduje długoterminowego wzrostu biomasy, ewolucji biofilmu ani dynamiki społeczności. Należy używać niezależnych warunków testowych i raportować reszty, niepewność oraz zakres, w którym walidacja obowiązuje.

## 9. Minimalne kryteria akceptacji

Przyszła implementacja modelu biologicznego nie jest ukończona, dopóki:

- zmiana inokulum w L1 zmienia tylko te składniki biologiczne, które uzasadnia wybrany profil, a interfejs odświeża wszystkie zależne wyniki;
- L0 pozostaje niezależny od wyboru inokulum;
- tryby czystej kultury i konsorcjum mieszanego są wyraźnie odróżnione;
- model rozdziela pobór ChZT, produkcję biomasy, alternatywne ścieżki zużycia elektronów i transfer elektronów do anody;
- bilanse masy/ChZT i ładunku pozostają w udokumentowanych tolerancjach numerycznych;
- przetestowane są ostrzeżenia dotyczące zakresów temperatury, pH, substratu i tlenu;
- brakujące/ilustracyjne parametry są widoczne w interfejsie i eksporcie manifestu;
- porównania A/B w identycznych warunkach są powtarzalne;
- testy obejmują zerowy substrat, zerową aktywną biomasę, obwód otwarty, brak wykonalnej podaży elektronów i warunki poza zakresem;
- twierdzenia naukowe są ograniczone do domeny kalibracji/walidacji.

## 10. Kluczowa decyzja projektowa

**Użytkownik wybiera system biologiczny; katalog dostarcza jego udokumentowany profil parametrów; model oblicza konsekwencje tego wyboru.** Zaawansowany użytkownik może nadpisywać parametry dla opisanego eksperymentu, ale domyślny interfejs nie powinien wymagać zgadywania stałych kinetycznych. Biologia, materiał anody, ORR katody i transport w reaktorze pozostają odrębnymi, lecz sprzężonymi warstwami modelu.
