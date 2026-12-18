/**
 * Emberwick content — the things in the dark.
 *
 * AUTHORING RULE: every number here is a "level 1" value. `enemyUnit()` in ./encounters scales
 * maxHp with the hp curve and scales attack, thorns, barrier and regen stats — plus the flat parts
 * of damage / heal / intensity-status amounts inside abilities — with the attack curve. Durations
 * (blind, slow, stun…), evade stacks, percentages and percent stats (armor, haste, crit, dodge,
 * lifesteal) are never scaled.
 *
 * Budget at level 1: roughly 20 hp and 1.5 dps per point of threat; an encounter is normalised to
 * a total of 2 threat, so a lone threat-2 enemy fights at exactly these numbers.
 * Basic attacks use `atk(0)`: damage = the enemy's attack stat × attackScale.
 */
import type { EnemyDef, Stats } from '../types';
import { ZERO_STATS } from '../types';
import { atk, cleanse, heal, on, proc, pure, sc, st, stat, strip } from './fx';

function stats(p: Partial<Stats>): Stats {
  return { ...ZERO_STATS, ...p };
}

const REGULARS: EnemyDef[] = [
  // ---- fodder (threat 1) --------------------------------------------------------------------
  {
    id: 'rat',
    name: 'Cellar Rat',
    visual: 'rat',
    stats: stats({ maxHp: 18, attack: 2 }),
    minRound: 1,
    threat: 1,
    blurb: 'Fat on candle ends. Comes in more than ones.',
    abilities: [
      { id: 'rat_gnaw', name: 'Gnaw', cooldown: 1.2, effects: [on('use', [atk(0)])], text: 'Every 1.2s: attacks.' },
    ],
  },
  {
    id: 'plague_rat',
    name: 'Plague Rat',
    visual: 'rat',
    stats: stats({ maxHp: 16, attack: 2 }),
    minRound: 2,
    threat: 1,
    blurb: 'Its bite is small. What it leaves behind is not. Kill it first or cleanse.',
    abilities: [
      {
        id: 'plague_rat_bite',
        name: 'Festering Bite',
        cooldown: 3,
        effects: [on('use', [atk(0), st('poison', 0.6)])],
        text: 'Every 3s: attacks and applies [Poison].',
      },
    ],
  },
  {
    id: 'moth',
    name: 'Dust Moth',
    visual: 'moth',
    stats: stats({ maxHp: 14, attack: 2.3, dodge: 25 }),
    minRound: 1,
    threat: 1,
    blurb: 'Hard to pin down. Slow, heavy weapons will mostly hit air.',
    abilities: [
      { id: 'moth_flutter', name: 'Flutter', cooldown: 1.4, effects: [on('use', [atk(0)])], text: 'Every 1.4s: attacks.' },
      {
        id: 'moth_dust',
        name: 'Dusted Wings',
        effects: [on('battleStart', [st('evade', 1)])],
        text: 'Battle start: gains 1 [Evade].',
      },
    ],
  },
  {
    id: 'moth_swarm',
    name: 'Moth Swarm',
    visual: 'moth',
    stats: stats({ maxHp: 15, attack: 1, dodge: 10 }),
    minRound: 5,
    threat: 1,
    blurb: 'Many small bites. Thorns and on-hurt effects feast on it.',
    abilities: [
      {
        id: 'moth_swarm_bites',
        name: 'Swarm',
        cooldown: 1.1,
        effects: [on('use', [atk(0, { hits: 2 })])],
        text: 'Every 1.1s: attacks twice.',
      },
      {
        id: 'moth_swarm_dust',
        name: 'Dust in the Eyes',
        effects: [on('hit', [st('blind', 1)], { chance: 10 })],
        text: 'On hit: 10% chance to apply 1s [Blind].',
      },
    ],
  },
  {
    id: 'wisp',
    name: 'Snuff Wisp',
    visual: 'wisp',
    stats: stats({ maxHp: 13, attack: 2, dodge: 15 }),
    minRound: 3,
    threat: 1,
    blurb: 'A cold little breath. Saps your strength while something bigger does the work.',
    abilities: [
      {
        id: 'wisp_snuff',
        name: 'Snuff',
        cooldown: 2.6,
        effects: [on('use', [pure(2), st('weak', 1.5), strip('might', 1)])],
        text: 'Every 2.6s: deals pure damage, applies 1.5s [Weak] and removes [Might].',
      },
    ],
  },

  // ---- line enemies (threat 2) --------------------------------------------------------------
  {
    id: 'husk',
    name: 'Hollow Husk',
    visual: 'husk',
    stats: stats({ maxHp: 42, attack: 5 }),
    minRound: 1,
    threat: 2,
    blurb: 'Someone who stayed too long. Slow, simple, and angrier near the end.',
    abilities: [
      { id: 'husk_slam', name: 'Slam', cooldown: 1.8, effects: [on('use', [atk(0)])], text: 'Every 1.8s: attacks.' },
      {
        id: 'husk_lurch',
        name: 'Lurch',
        effects: [on('lowHp', [st('haste', 4)])],
        text: 'At half HP: gains 4s [Haste].',
      },
    ],
  },
  {
    id: 'rot_husk',
    name: 'Bloated Husk',
    visual: 'husk',
    stats: stats({ maxHp: 40, attack: 4 }),
    minRound: 6,
    threat: 2,
    blurb: 'Full of something. Every blow you land lets a little out.',
    abilities: [
      { id: 'rot_husk_slam', name: 'Sodden Slam', cooldown: 2, effects: [on('use', [atk(0)])], text: 'Every 2s: attacks.' },
      {
        id: 'rot_husk_spores',
        name: 'Weeping Sores',
        effects: [on('hurt', [st('poison', 0.5)], { chance: 20, icd: 2 })],
        text: 'On hurt: 20% chance to apply [Poison] to the attacker (once per 2s).',
      },
      {
        id: 'rot_husk_burst',
        name: 'Rupture',
        effects: [on('lowHp', [st('poison', 1.2)])],
        text: 'At half HP: applies a burst of [Poison].',
      },
    ],
  },
  {
    id: 'crow',
    name: 'Carrion Crow',
    visual: 'crow',
    stats: stats({ maxHp: 32, attack: 3.4, crit: 20 }),
    minRound: 2,
    threat: 2,
    blurb: 'Goes for the eyes. Fast, so [Bleed] and [Thorns] punish it.',
    abilities: [
      {
        id: 'crow_peck',
        name: 'Peck',
        cooldown: 1,
        effects: [on('use', [atk(0)]), on('use', [st('blind', 1.5)], { every: 4 })],
        text: 'Every 1s: attacks. Every 4th peck applies 1.5s [Blind].',
      },
    ],
  },
  {
    id: 'tallow',
    name: 'Tallow Drip',
    visual: 'tallow',
    stats: stats({ maxHp: 36, attack: 3 }),
    minRound: 2,
    threat: 2,
    blurb: 'A blob of wax with a lit wick. It spits, and it sticks.',
    abilities: [
      {
        id: 'tallow_spit',
        name: 'Spit Wax',
        cooldown: 2.2,
        effects: [on('use', [atk(0), st('burn', 1.2)])],
        text: 'Every 2.2s: attacks and applies [Burn].',
      },
      {
        id: 'tallow_sticky',
        name: 'Sticky',
        effects: [on('hurt', [st('slow', 1)], { chance: 25 })],
        text: 'On hurt: 25% chance to apply 1s [Slow] to the attacker.',
      },
    ],
  },
  {
    id: 'bramble',
    name: 'Bramble Knot',
    visual: 'bramble',
    stats: stats({ maxHp: 44, attack: 4, thorns: 0.4 }),
    minRound: 3,
    threat: 2,
    blurb: 'Hits back every time it is touched, and regrows. Few big blows beat many small ones.',
    abilities: [
      { id: 'bramble_lash', name: 'Lash', cooldown: 2.2, effects: [on('use', [atk(0)])], text: 'Every 2.2s: attacks.' },
      {
        id: 'bramble_regrow',
        name: 'Regrow',
        effects: [on('tick', [heal(sc(0, ['selfMaxHp', 0.03]))], { every: 3 })],
        text: 'Every 3s: heals 3% of its max HP. Starts with [Thorns].',
      },
    ],
  },
  {
    id: 'witch',
    name: 'Tallow Witch',
    visual: 'witch',
    stats: stats({ maxHp: 30, attack: 3 }),
    minRound: 4,
    threat: 2,
    blurb: 'Hexes you open and stitches her friends shut. Rarely alone.',
    abilities: [
      {
        id: 'witch_hex',
        name: 'Hex',
        cooldown: 3,
        effects: [on('use', [proc(4.5), st('exposed', 2)])],
        text: 'Every 3s: deals damage and applies 2s [Exposed].',
      },
      {
        id: 'witch_mend',
        name: 'Mend',
        cooldown: 5,
        effects: [on('use', [heal(sc(0, ['selfMaxHp', 0.1]), 'allAllies')])],
        text: 'Every 5s: heals all allies for 10% of her max HP.',
      },
    ],
  },
  {
    id: 'hound',
    name: 'Ember Hound',
    visual: 'hound',
    stats: stats({ maxHp: 34, attack: 2.3, haste: 20 }),
    minRound: 5,
    threat: 2,
    blurb: 'All teeth and hurry. Its wounds punish builds that use many items.',
    abilities: [
      {
        id: 'hound_maul',
        name: 'Maul',
        cooldown: 0.9,
        effects: [on('use', [atk(0)]), on('use', [st('bleed', 1)], { every: 3 })],
        text: 'Every 0.9s: attacks. Every 3rd bite applies [Bleed].',
      },
    ],
  },
  {
    id: 'mimic',
    name: 'Hungry Chest',
    visual: 'mimic',
    stats: stats({ maxHp: 38, attack: 4, armor: 10 }),
    minRound: 4,
    threat: 2,
    blurb: 'It looked like a reward. It still might be, if you can get the lid off.',
    abilities: [
      {
        id: 'mimic_lid',
        name: 'Shut Tight',
        effects: [on('battleStart', [st('evade', 2)])],
        text: 'Battle start: gains 2 [Evade].',
      },
      {
        id: 'mimic_snap',
        name: 'Snap',
        cooldown: 1.6,
        effects: [on('use', [atk(0, { bonusCrit: 25 })])],
        text: 'Every 1.6s: attacks with +25 Crit.',
      },
      {
        id: 'mimic_coins',
        name: 'Coin Spray',
        effects: [on('hurt', [st('blind', 1)], { chance: 20 })],
        text: 'On hurt: 20% chance to apply 1s [Blind] to the attacker.',
      },
    ],
  },
  {
    id: 'cultist',
    name: 'Snuff Cultist',
    visual: 'cultist',
    stats: stats({ maxHp: 34, attack: 4 }),
    minRound: 5,
    threat: 2,
    blurb: 'Prays for the dark, and the dark answers. Everything near him hits harder the longer he chants.',
    abilities: [
      { id: 'cultist_dagger', name: 'Dagger', cooldown: 1.6, effects: [on('use', [atk(0)])], text: 'Every 1.6s: attacks.' },
      {
        id: 'cultist_litany',
        name: 'Dark Litany',
        cooldown: 8,
        effects: [on('use', [st('might', 1, 'allAllies'), cleanse(1, 'allAllies')])],
        text: 'Every 8s: all allies gain [Might] and cleanse 1 debuff.',
      },
    ],
  },

  // ---- elites (threat 3) --------------------------------------------------------------------
  {
    id: 'knight',
    name: 'Rusted Knight',
    visual: 'knight',
    stats: stats({ maxHp: 60, attack: 7.5, armor: 40, barrier: 10 }),
    minRound: 4,
    threat: 3,
    blurb: 'Still on duty. Heavy armor shrugs off blows; poison, burn and pure damage do not care.',
    abilities: [
      { id: 'knight_cleave', name: 'Cleave', cooldown: 2.4, effects: [on('use', [atk(0)])], text: 'Every 2.4s: attacks.' },
      {
        id: 'knight_shield',
        name: 'Shield Up',
        cooldown: 6,
        effects: [on('use', [st('barrier', 8)])],
        text: 'Every 6s: gains [Barrier]. Starts with [Barrier].',
      },
    ],
  },
  {
    id: 'cinder_knight',
    name: 'Cinder Knight',
    visual: 'knight',
    stats: stats({ maxHp: 52, attack: 5, armor: 20, thorns: 0.4 }),
    minRound: 9,
    threat: 3,
    blurb: 'His armor never cooled. Touching him costs you; so does being touched.',
    abilities: [
      {
        id: 'cinder_knight_brand',
        name: 'Brand',
        cooldown: 2.6,
        effects: [on('use', [atk(0), st('burn', 0.8)])],
        text: 'Every 2.6s: attacks and applies [Burn]. Starts with [Thorns].',
      },
      {
        id: 'cinder_knight_flare',
        name: 'Flare Up',
        effects: [on('lowHp', [st('might', 2), st('burn', 1.5)])],
        text: 'At half HP: gains [Might] and applies a burst of [Burn].',
      },
    ],
  },
  {
    id: 'golem',
    name: 'Wax Golem',
    visual: 'golem',
    stats: stats({ maxHp: 75, attack: 10, armor: 15 }),
    minRound: 6,
    threat: 3,
    blurb: 'Slow, enormous blows. One dodge or one moment of [Blind] is worth a great deal.',
    abilities: [
      {
        id: 'golem_crush',
        name: 'Crush',
        cooldown: 3.2,
        effects: [on('use', [atk(0)]), on('use', [st('stun', 1)], { every: 3 })],
        text: 'Every 3.2s: attacks. Every 3rd blow applies 1s [Stun].',
      },
      {
        id: 'golem_harden',
        name: 'Harden',
        effects: [on('lowHp', [st('barrier', 15)])],
        text: 'At half HP: gains [Barrier].',
      },
    ],
  },
  {
    id: 'wraith',
    name: 'Gloam Wraith',
    visual: 'wraith',
    stats: stats({ maxHp: 50, attack: 8.5, dodge: 20, lifesteal: 30 }),
    minRound: 7,
    threat: 3,
    blurb: 'Half here. Drinks what it takes from you; burst it down or starve it.',
    abilities: [
      {
        id: 'wraith_veil',
        name: 'Veil',
        effects: [on('battleStart', [st('evade', 2)])],
        text: 'Battle start: gains 2 [Evade].',
      },
      {
        id: 'wraith_drain',
        name: 'Drain',
        cooldown: 2,
        effects: [on('use', [atk(0)]), on('use', [st('slow', 1.5)], { every: 2 })],
        text: 'Every 2s: attacks and heals for part of the damage. Every 2nd touch applies 1.5s [Slow].',
      },
    ],
  },
];

const BOSSES: EnemyDef[] = [
  // Round 5 — teaches stun timing and that fights get worse the longer they run.
  {
    id: 'boss_bellringer',
    name: 'The Bellringer',
    visual: 'boss_bellringer',
    boss: true,
    stats: stats({ maxHp: 80, attack: 5, armor: 10 }),
    minRound: 5,
    threat: 4,
    blurb: 'He rings so the dark knows where to come. Each toll lands harder than the last.',
    abilities: [
      { id: 'bellringer_toll', name: 'Toll', cooldown: 2, effects: [on('use', [atk(0)])], text: 'Every 2s: attacks.' },
      {
        id: 'bellringer_peal',
        name: 'Deafening Peal',
        cooldown: 7,
        effects: [on('use', [st('stun', 1), st('exposed', 2)])],
        text: 'Every 7s: applies 1s [Stun] and 2s [Exposed].',
      },
      {
        id: 'bellringer_chime',
        name: 'Rising Chime',
        effects: [on('tick', [st('might', 0.6)], { every: 4 })],
        text: 'Every 4s: gains [Might].',
      },
      {
        id: 'bellringer_last_toll',
        name: 'Last Toll',
        effects: [on('lowHp', [st('haste', 6), st('barrier', 15)])],
        text: 'At half HP: gains 6s [Haste] and [Barrier].',
      },
    ],
  },
  // Round 10 — evasive, blinding, poisonous; frenzies and drinks at half hp.
  {
    id: 'boss_broodmother',
    name: 'The Broodmother',
    visual: 'boss_broodmother',
    boss: true,
    stats: stats({ maxHp: 80, attack: 4, dodge: 10 }),
    minRound: 10,
    threat: 4,
    blurb: 'Matriarch of everything that ever circled a flame. Her dust blinds; her hunger wakes late.',
    abilities: [
      {
        id: 'broodmother_buffet',
        name: 'Wing Buffet',
        cooldown: 1.6,
        effects: [on('use', [atk(0, { hits: 2, attackScale: 0.6 })])],
        text: 'Every 1.6s: attacks twice.',
      },
      {
        id: 'broodmother_dust',
        name: 'Blinding Dust',
        cooldown: 6,
        effects: [on('use', [st('blind', 2), st('poison', 1)])],
        text: 'Every 6s: applies 2s [Blind] and [Poison].',
      },
      {
        id: 'broodmother_scales',
        name: 'Shed Scales',
        effects: [on('hurt', [st('evade', 1)], { every: 6 })],
        text: 'Every 6th time she is hurt: gains 1 [Evade].',
      },
      {
        id: 'broodmother_frenzy',
        name: 'Brood Frenzy',
        effects: [on('lowHp', [stat('haste', 20), stat('lifesteal', 25), st('regen', 2)])],
        text: 'At half HP: gains +20 Haste, +25 Lifesteal and [Regen].',
      },
    ],
  },
  // Round 15 — armored burner who rebuilds a shell; at half hp he melts: no armor, much faster.
  {
    id: 'boss_tallowking',
    name: 'The Tallow King',
    visual: 'boss_tallowking',
    boss: true,
    stats: stats({ maxHp: 80, attack: 7.2, armor: 20 }),
    minRound: 15,
    threat: 4,
    blurb: 'A candle the size of a throne, and still burning down. When he starts to run, so should you.',
    abilities: [
      {
        id: 'tallowking_crush',
        name: 'Scepter Crush',
        cooldown: 1.6,
        effects: [on('use', [atk(0, { attackScale: 0.68 })])],
        text: 'Every 1.6s: attacks.',
      },
      {
        id: 'tallowking_decree',
        name: 'Molten Decree',
        cooldown: 5,
        effects: [on('use', [st('burn', 1), st('might', 0.3)])],
        text: 'Every 5s: applies [Burn] and gains [Might].',
      },
      {
        id: 'tallowking_shell',
        name: 'Wax Shell',
        cooldown: 8,
        effects: [on('use', [st('barrier', sc(0, ['selfMaxHp', 0.04]))])],
        text: 'Every 8s: gains [Barrier] equal to 4% of his max HP.',
      },
      {
        id: 'tallowking_meltdown',
        name: 'Meltdown',
        effects: [on('lowHp', [stat('armor', -20), stat('haste', 15), st('burn', 1.5)])],
        text: 'At half HP: loses 20 Armor, gains +15 Haste and applies a burst of [Burn].',
      },
    ],
  },
  // Round 20 — strips your buffs, and the dark itself deals growing pure damage: a soft enrage.
  {
    id: 'boss_snuffer',
    name: 'The Snuffer',
    visual: 'boss_snuffer',
    boss: true,
    stats: stats({ maxHp: 80, attack: 7, dodge: 10 }),
    minRound: 20,
    threat: 4,
    blurb: 'The bottom of the Wick, standing up. He is in no hurry. The dark is doing the work.',
    abilities: [
      {
        id: 'snuffer_reap',
        name: 'Reap',
        cooldown: 1.5,
        effects: [on('use', [atk(0, { attackScale: 0.76 })])],
        text: 'Every 1.5s: attacks.',
      },
      {
        id: 'snuffer_snuff',
        name: 'Snuff',
        cooldown: 8,
        effects: [on('use', [strip('barrier', 0.5), strip('might', 0.05), st('blind', 1.5)])],
        text: 'Every 8s: removes [Barrier] and [Might] from you and applies 1.5s [Blind].',
      },
      {
        id: 'snuffer_dark',
        name: 'The Dark Closes In',
        effects: [on('tick', [pure(sc(0, ['time', 0.015]))])],
        text: 'Every second: deals pure damage that grows the longer the battle lasts.',
      },
      {
        id: 'snuffer_last_light',
        name: 'Last Light',
        effects: [on('lowHp', [strip('regen', 'all'), strip('evade', 'all'), st('blind', 3), stat('lifesteal', 20)])],
        text: 'At half HP: removes your [Regen] and [Evade], applies 3s [Blind] and gains +20 Lifesteal.',
      },
    ],
  },
];

export const ENEMIES: EnemyDef[] = [...REGULARS, ...BOSSES];
