/** Beispielkonten der Demo (VITE_DEMO=1): Umschalter unten rechts. Im normalen Build nicht enthalten. */
export type DemoAccountId = 'admin' | 'nord' | 'uhd' | 'lead' | 'extern';
export interface DemoAccount { id: DemoAccountId; sub: string; name: string; role: string; hint: string }

export const DEMO_ACCOUNTS: DemoAccount[] = [
  { id: 'admin', sub: 'demo', name: 'Max Beispiel', role: 'Administration', hint: 'Sieht die ganze Werkbank' },
  { id: 'uhd', sub: 'demo-uhd', name: 'Lena Weber', role: 'User-Help-Desk', hint: 'Freigegebene Seiten, Werkzeuge und Infrastruktur' },
  { id: 'lead', sub: 'demo-lead', name: 'Sabine Hoffmann', role: 'Abteilungsleitung', hint: 'Freigegebene Seiten und Werkzeuge' },
  { id: 'extern', sub: 'demo-extern', name: 'Jan Kowalski (NordNetz GmbH)', role: 'Extern', hint: 'Nur ausdrücklich Freigegebenes' },
];
