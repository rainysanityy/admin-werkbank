/** Startseite: Rollennamen und Art der Lagerbuchung mit Symbol */
import type { HomeRole, StockMovement } from '../api/types';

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
export const TEAM_KIND: Record<'persoenlich' | 'dienstlich' | 'mobil' | 'rufbereitschaft', { label: string; icon: string; away: boolean }> = {
  persoenlich: { label: 'Persönlich abwesend', icon: 'user_off', away: true },
  dienstlich: { label: 'Dienstlich abwesend', icon: 'briefcase', away: true },
  mobil: { label: 'Mobiles Arbeiten', icon: 'home_share', away: false },
  rufbereitschaft: { label: 'Rufbereitschaft', icon: 'phone_call', away: false },
};
