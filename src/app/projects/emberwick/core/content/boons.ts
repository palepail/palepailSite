/**
 * Emberwick content — boons: permanent passives granted after a boss, taking no backpack space.
 * tier N is offered after the Nth boss (and later); tier 0 can appear in any offer.
 */
import type { BoonDef } from '../types';
import { charge, cleanse, heal, mult, on, pure, sc, st, strip } from './fx';

export const BOONS: BoonDef[] = [
  // ---- tier 0: always-useful filler ---------------------------------------------------------
  {
    id: 'spare_wick',
    name: 'Spare Wick',
    tier: 0,
    run: { lives: 1 },
    text: 'Gain 1 life.',
    flavor: 'One more chance to be wrong.',
  },
  {
    id: 'pocket_change',
    name: 'Pocket Change',
    tier: 0,
    run: { income: 1 },
    text: '+1 gold after every fight.',
    flavor: 'The dark pays poorly, but it pays.',
  },

  // ---- tier 1: the Bellringer ---------------------------------------------------------------
  {
    id: 'kindled_edge',
    name: 'Kindled Edge',
    tier: 1,
    effects: [on('battleStart', [st('might', 3)])],
    text: 'Battle start: gain 3 [Might].',
    flavor: 'Hold anything to the flame long enough and it learns to cut.',
  },
  {
    id: 'waxen_skin',
    name: 'Waxen Skin',
    tier: 1,
    stats: { armor: 8 },
    effects: [on('battleStart', [st('barrier', 10)])],
    text: '+8 Armor. Battle start: gain 10 [Barrier].',
    flavor: 'It itches. That means it is working.',
  },
  {
    id: 'bell_echo',
    name: 'Bell Echo',
    tier: 1,
    effects: [on('battleStart', [st('stun', 1, 'allEnemies'), charge(1, 'all')])],
    text: 'Battle start: apply 1s [Stun] to all enemies and charge all your items 1s.',
    flavor: 'You still hear it. Now they do too.',
  },
  {
    id: 'second_wind',
    name: 'Second Wind',
    tier: 1,
    effects: [on('fatal', [heal(sc(0, ['selfMaxHp', 0.3]))])],
    text: 'Once per battle, when you would die: heal 30% of your max HP.',
    flavor: 'A flame gutters before it goes out. Sometimes it changes its mind.',
  },
  {
    id: 'hagglers_tongue',
    name: "Haggler's Tongue",
    tier: 1,
    run: { shopDiscount: 10, rerollDiscount: 1 },
    text: 'Shop items cost 10% less; rerolls cost 1 less.',
    flavor: 'Even down here, everything has a price and a lower one.',
  },

  // ---- tier 2: the Broodmother --------------------------------------------------------------
  {
    id: 'brood_venom',
    name: 'Brood Venom',
    tier: 2,
    stats: { potency: 20 },
    effects: [on('hit', [st('poison', 2)], { every: 3 })],
    text: '+20 Potency. Every 3rd hit: apply 2 [Poison].',
    flavor: 'Her children were not the only thing she left behind.',
  },
  {
    id: 'moth_grace',
    name: 'Moth Grace',
    tier: 2,
    effects: [on('battleStart', [st('evade', 2)]), on('dodge', [heal(3)])],
    text: 'Battle start: gain 2 [Evade]. On dodge: heal 3.',
    flavor: 'To be missed is its own small mercy.',
  },
  {
    id: 'bloodwick',
    name: 'Bloodwick',
    tier: 2,
    stats: { lifesteal: 10 },
    effects: [on('kill', [heal(sc(0, ['selfMaxHp', 0.15]))])],
    text: '+10 Lifesteal. On kill: heal 15% of your max HP.',
    flavor: 'It burns red and asks for more.',
  },
  {
    id: 'slow_burn',
    name: 'Slow Burn',
    tier: 2,
    effects: [on('tick', [st('burn', 3, 'allEnemies')], { every: 2 })],
    text: 'Every 2s: apply 3 [Burn] to all enemies.',
    flavor: 'Stand near the lantern long enough and you become kindling.',
  },
  {
    id: 'deep_pockets',
    name: 'Deep Pockets',
    tier: 2,
    run: { shopSlots: 1 },
    text: 'The shop offers 1 more item.',
    flavor: 'The peddler looks at you differently now. Hungrier.',
  },

  // ---- tier 3: the Tallow King --------------------------------------------------------------
  {
    id: 'long_vigil',
    name: 'Long Vigil',
    tier: 3,
    effects: [on('tick', [st('might', 1)], { every: 2 })],
    text: 'Every 2s: gain 1 [Might].',
    flavor: 'Whoever waits longest wins. This is the whole of strategy.',
  },
  {
    id: 'kings_tallow',
    name: "King's Tallow",
    tier: 3,
    stats: { maxHp: 25, regen: 2 },
    effects: [on('lowHp', [cleanse(2), st('regen', 8)])],
    text: '+25 Max HP, +2 Regen. At half HP: cleanse 2 debuffs and gain 8 [Regen].',
    flavor: 'There was a great deal of him. Some of it is yours now.',
  },
  {
    id: 'molten_core',
    name: 'Molten Core',
    tier: 3,
    effects: [on('applyDebuff', [pure(3)], { icd: 0.4 })],
    text: 'Whenever you apply a debuff: deal 3 pure damage (once per 0.4s).',
    flavor: 'Every small cruelty, with interest.',
  },
  {
    id: 'overwound',
    name: 'Overwound',
    tier: 3,
    stats: { haste: 15 },
    effects: [on('itemUse', [charge(0.5, 'all')], { every: 6, icd: 2 })],
    text: '+15 Haste. Every 6th item you use: charge all your items 0.5s (once per 2s).',
    flavor: 'Past the point the maker intended. Well past.',
  },
  {
    id: 'royal_seal',
    name: 'Royal Seal',
    tier: 3,
    run: { income: 2, luck: 25 },
    text: '+2 gold after every fight. +25% chance of rare items in the shop.',
    flavor: 'Pressed in wax, naturally. It still opens doors.',
  },

  // ---- tier 4: the Snuffer (endless) --------------------------------------------------------
  {
    id: 'dark_adapted',
    name: 'Dark-Adapted',
    tier: 4,
    stats: { crit: 20, critDmg: 50 },
    effects: [on('crit', [charge(0.3, 'all')], { icd: 1 })],
    text: '+20 Crit, +50 Crit Damage. On crit: charge all your items 0.3s (once per second).',
    flavor: 'Your eyes have stopped asking for light.',
  },
  {
    id: 'last_cinder',
    name: 'Last Cinder',
    tier: 4,
    cooldown: 4,
    effects: [
      on('use', [mult('poison', 1.3, 'allEnemies'), mult('burn', 1.3, 'allEnemies'), mult('bleed', 1.3, 'allEnemies')]),
    ],
    text: "Every 4s: increase all enemies' [Poison], [Burn] and [Bleed] by 30%.",
    flavor: 'What it touches does not stop hurting.',
  },
  {
    id: 'undying_ember',
    name: 'Undying Ember',
    tier: 4,
    run: { lives: 1 },
    effects: [on('fatal', [heal(sc(0, ['selfMaxHp', 0.6])), cleanse(3)])],
    text: 'Gain 1 life. Once per battle, when you would die: heal 60% of your max HP and cleanse 3 debuffs.',
    flavor: 'He snuffed everything else. This one he only pinched.',
  },
  {
    id: 'snuffers_hand',
    name: "Snuffer's Hand",
    tier: 4,
    effects: [
      on('battleStart', [
        strip('barrier', 'all', 'allEnemies'),
        strip('evade', 'all', 'allEnemies'),
        strip('might', 'all', 'allEnemies'),
        st('exposed', 6, 'allEnemies'),
      ]),
    ],
    text: 'Battle start: remove all [Barrier], [Evade] and [Might] from all enemies and apply 6s [Exposed] to them.',
    flavor: 'It fits your arm as if it had been waiting.',
  },
  {
    id: 'endless_wick',
    name: 'Endless Wick',
    tier: 4,
    effects: [on('tick', [heal(sc(0, ['selfMaxHp', 0.02])), st('barrier', 2)])],
    text: 'Every second: heal 2% of your max HP and gain 2 [Barrier].',
    flavor: 'No one has found the bottom of it. You have stopped looking.',
  },
  {
    id: 'hoarders_hollow',
    name: "Hoarder's Hollow",
    tier: 4,
    run: { shopSlots: 1, cellDiscount: 2, income: 2 },
    text: 'The shop offers 1 more item. Backpack cells cost 2 less. +2 gold after every fight.',
    flavor: 'A pocket in the dark, and the dark does not charge rent.',
  },
];
