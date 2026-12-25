/** Startseite: Rollennamen und Art der Lagerbuchung mit Symbol */
import type { CalKind, HomeRole, StockMovement } from '../api/types';

export const HOME_ROLE_LABEL: Record<HomeRole, string> = { admin: 'Admin', lead: 'Abteilungsleitung', uhd: 'User-Help-Desk', extern: 'Extern' };

export const MOVE_KIND: Record<StockMovement['kind'], { label: string; icon: string }> = {
  in: { label: 'Zugang', icon: 'package_in' },
  out: { label: 'Ausgabe', icon: 'package_out' },
  return: { label: 'Rücknahme', icon: 'return' },
  repair: { label: 'In Reparatur', icon: 'repair' },
  retire: { label: 'Ausgesondert', icon: 'archive' },
  correct: { label: 'Korrektur', icon: 'edit' },
  delete: { label: 'Gelöscht', icon: 'delete' },
};

/** Anwesenheit (wie CAL_KIND in TeamCalendar.tsx; hier eigene Kopie, damit die Startseite die Seite nicht mitlädt) */
export const TEAM_KIND: Record<CalKind, { label: string; icon: string }> = {
  persoenlich: { label: 'Persönlich abwesend', icon: 'user_off' },
  dienstlich: { label: 'Dienstlich abwesend', icon: 'briefcase' },
  mobil: { label: 'Mobiles Arbeiten', icon: 'home_share' },
  rufbereitschaft: { label: 'Rufbereitschaft', icon: 'phone_call' },
  freitext: { label: 'Freitext', icon: 'edit' },
};
