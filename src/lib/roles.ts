import type { Role } from './types';

const WORDS: Record<string, Role> = {
  vocals: 'vocal', vocal: 'vocal', voice: 'vocal', lead: 'vocal', vox: 'vocal',
  backing: 'backing', choir: 'backing', harmony: 'backing', harmonies: 'backing', back: 'backing',
  bass: 'bass',
  drums: 'drums', drum: 'drums', kit: 'drums',
  kick: 'kick', snare: 'snare', toms: 'toms', tom: 'toms', hats: 'hats', hat: 'hats', hihat: 'hats', hh: 'hats',
  cymbals: 'cymbals', cymbal: 'cymbals', crash: 'cymbals', ride: 'cymbals',
  percussion: 'percussion', perc: 'percussion', shaker: 'percussion', congas: 'percussion', clap: 'percussion',
  guitar: 'guitar', guitars: 'guitar', gtr: 'guitar', acoustic: 'guitar', electric: 'guitar',
  piano: 'piano',
  keys: 'keys', keyboard: 'keys', synth: 'keys', organ: 'keys',
  strings: 'strings', violin: 'strings', viola: 'strings', cello: 'strings',
  brass: 'brass', trumpet: 'brass', trombone: 'brass', horn: 'brass', horns: 'brass',
  wind: 'wind', woodwind: 'wind', sax: 'wind', saxophone: 'wind', flute: 'wind', clarinet: 'wind',
  pads: 'pads', pad: 'pads',
  other: 'other', instrumental: 'other', accompaniment: 'other',
};

export const ROLE_NAMES: Record<Role, string> = {
  vocal: 'Vocals', backing: 'Backing', bass: 'Bass', drums: 'Drums', kick: 'Kick', snare: 'Snare', toms: 'Toms',
  hats: 'Hi-hat', cymbals: 'Cymbals', percussion: 'Percussion', guitar: 'Guitar', piano: 'Piano', keys: 'Keys',
  strings: 'Strings', brass: 'Brass', wind: 'Woodwind', pads: 'Pads', other: 'Other',
};

export const ROLE_ORDER: Role[] = [
  'vocal', 'backing', 'bass', 'drums', 'kick', 'snare', 'toms', 'hats', 'cymbals', 'percussion',
  'guitar', 'piano', 'keys', 'strings', 'brass', 'wind', 'pads', 'other',
];

const stem = (file: string) => file.replace(/\.[a-z0-9]{2,4}$/i, '');

/** Works out what a file holds from its name. The last words count most, so "Tom's song_drums" is drums. */
export function roleFromName(file: string): { role: Role; label: string; known: boolean } {
  const base = stem(file);
  const text = base.toLowerCase();
  const found = (role: Role, label = ROLE_NAMES[role]) => ({ role, label, known: true });
  if (/no[ _-]?vocals?/.test(text)) return found('other', 'Music');
  if (/back(ing)?[ _-]?vocals?|vocals?[ _-]?back(ing)?/.test(text)) return found('backing');
  if (/bass[ _-]?drum/.test(text)) return found('kick');
  if (/bass[ _-]?(guitar|gtr)/.test(text)) return found('bass');
  const lead = /lead[ _-]?(guitar|gtr)/.test(text), rhythm = /rhythm[ _-]?(guitar|gtr)/.test(text);
  if (lead) return found('guitar', 'Lead guitar');
  if (rhythm) return found('guitar', 'Rhythm guitar');
  if (/narrat|spoken|voice ?over|dialogue?|announc/.test(text)) return found('vocal', 'Narration');
  if (/sfx|effects?|foley|ambien|atmos/.test(text)) return found('other', 'Effects');
  const words = text.split(/[^a-z]+/).filter(Boolean);
  for (let i = words.length - 1; i >= 0; i--) {
    const role = Object.prototype.hasOwnProperty.call(WORDS, words[i]) ? WORDS[words[i]] : undefined;
    if (role) return found(role);
  }
  const clean = base.replace(/[_]+/g, ' ').trim();
  return { role: 'other', label: clean ? clean.charAt(0).toUpperCase() + clean.slice(1, 22) : ROLE_NAMES.other, known: false };
}
