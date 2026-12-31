import type { Locale } from '../../i18n/types.ts';
import type { ReactorPartId } from '../../scene/types.ts';

export const PART_EXPLANATIONS: Record<Locale, Record<ReactorPartId, string>> = {
  pl: {
    anodeChamber: 'Beztlenowa komora ze ściekami — brak tlenu zmusza bakterie do oddawania elektronów na elektrodę.',
    cathodeChamber: 'Napowietrzana komora katodowa, gdzie elektrony, protony i tlen łączą się, tworząc wodę.',
    anodeElectrode: 'Porowata elektroda węglowa lub szczotka grafitowa zbierająca elektrony z biofilmu.',
    cathodeElectrode: 'Elektroda katodowa (bez katalizatora, np. czysty filc/tkanina węglowa, siatka stalowa, lub z katalizatorem Pt/C, MnO₂), na której zachodzi redukcja tlenu.',
    membrane: 'Membrana lub separator umożliwia transport jonów i może ograniczać przenikanie tlenu do anody. Model uwzględnia opór jonowy i transport tlenu; grubość na schemacie jest umowna.',
    biofilm: 'Żywa warstwa bakterii elektrogennych (np. Geobacter / Shewanella), które utleniają związki organiczne.',
    externalCircuit: 'Obwód zewnętrzny ze stanowiskowym modułem obciążenia (OLED) — tędy płyną elektrony, wykonując pracę elektryczną.',
    airCathodeWindow: 'Otwarte okno dyfuzyjne PTFE (GDL) dostarczające tlen bezpośrednio z powietrza bez napowietrzania cieczy.',
    tieRods: 'Cztery stalowe pręty gwintowane ze śrubami ściskające płyty akrylowe i uszczelki EPDM.',
    tubing: 'Silikonowe przewody doprowadzające ścieki i odprowadzające oczyszczony odpływ w trybie przepływowym.',
    referenceProbe: 'Elektroda referencyjna Ag/AgCl pozwalająca mierzyć potencjał samej anody podczas badań.',
  },
  en: {
    anodeChamber: 'Oxygen-free wastewater chamber — lack of oxygen forces microbes to donate electrons to the electrode.',
    cathodeChamber: 'Aerated cathode chamber where electrons, protons, and dissolved oxygen combine to form water.',
    anodeElectrode: 'Porous carbon fabric or graphite fiber brush harvesting electrons from the microbial biofilm.',
    cathodeElectrode: 'Cathode electrode (bare, e.g. carbon felt/cloth or stainless mesh, or catalyzed such as Pt/C or MnO₂) where oxygen reduction completes the circuit.',
    membrane: 'A membrane or separator allows ionic transport and may limit oxygen crossover to the anode. The model includes ionic resistance and oxygen transport; rendered thickness is schematic.',
    biofilm: 'Living layer of electrogenic microbes (e.g. Geobacter / Shewanella) oxidizing organic wastewater.',
    externalCircuit: 'External copper leads and benchtop OLED load module — electrons travel here to deliver electrical work.',
    airCathodeWindow: 'Open-air PTFE gas-diffusion frame letting ambient O₂ reach the cathode without liquid aeration.',
    tieRods: 'Four stainless-steel threaded tie rods and hex nuts clamping the acrylic plates and EPDM gaskets.',
    tubing: 'Silicone feed and effluent hoses carrying wastewater during continuous-flow operation.',
    referenceProbe: 'Ag/AgCl reference probe used in laboratory MFCs to measure individual electrode potentials.',
  },
};
