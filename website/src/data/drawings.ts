import dawn from '../assets/art/dock-dawn.svg?url';
import dawnPhone from '../assets/art/dock-dawn-phone.svg?url';
import day from '../assets/art/dock-day.svg?url';
import dayPhone from '../assets/art/dock-day-phone.svg?url';

/** The main drawing for each theme. The page shows it, and its head asks for it early. */
export const drawings = [
  { scheme: 'light', wide: day, phone: dayPhone },
  { scheme: 'dark', wide: dawn, phone: dawnPhone }
] as const;

/** Wide screens start here, also in the styles of Hero.astro. The page and its head must agree, or two drawings load. */
export const wideFrom = '52rem';
