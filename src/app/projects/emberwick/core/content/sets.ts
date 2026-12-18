/**
 * Emberwick content — the eight item sets. Tiers unlock at 2 / 4 / 6 items and are cumulative.
 */
import type { SetDef } from '../types';
import { charge, cleanse, heal, mult, on, proc, sc, st } from './fx';

export const SETS: SetDef[] = [
  {
    id: 'rot',
    name: 'Rotbloom',
    color: '#7c8f3a',
    blurb: 'Poison that never fades, fed until it blooms.',
    tiers: [
      { count: 2, stats: { potency: 30 }, text: '+30 Potency.' },
      {
        count: 4,
        effects: [
          on('tick', [st('poison', 4, 'allEnemies')], { every: 2 }),
          on('tick', [st('weak', 1)], { when: [{ by: 'target:poison', min: 10 }] }),
        ],
        text: 'Every 2s: apply 4 [Poison] to all enemies. Every second: if the enemy has 10+ [Poison], apply 1s [Weak].',
      },
      {
        count: 6,
        effects: [on('tick', [mult('poison', 1.2, 'allEnemies')], { every: 2 })],
        text: "Every 2s: increase all enemies' [Poison] by 20%.",
      },
    ],
  },
  {
    id: 'cinder',
    name: 'Cinderwake',
    color: '#c4622d',
    blurb: 'Burn that flares, gutters, and is made to flare again.',
    tiers: [
      {
        count: 2,
        effects: [on('battleStart', [st('burn', 8, 'allEnemies')])],
        text: 'Battle start: apply 8 [Burn] to all enemies.',
      },
      {
        count: 4,
        stats: { potency: 30 },
        effects: [on('tick', [st('burn', 4, 'allEnemies')])],
        text: '+30 Potency. Every second: apply 4 [Burn] to all enemies.',
      },
      {
        count: 6,
        effects: [on('tick', [mult('burn', 1.2)], { when: [{ by: 'target:burn', min: 10 }] })],
        text: 'Every second: if the enemy has 10+ [Burn], increase it by 20%.',
      },
    ],
  },
  {
    id: 'sanguine',
    name: 'Sanguine Court',
    color: '#8e2a3f',
    blurb: 'Bleed them, drink deep, and grow stronger the nearer you are to empty.',
    tiers: [
      { count: 2, stats: { lifesteal: 8 }, text: '+8 Lifesteal.' },
      {
        count: 4,
        effects: [on('hit', [st('bleed', 1)]), on('lowHp', [st('might', 8)])],
        text: 'On hit: apply 1 [Bleed]. At half HP: gain 8 [Might].',
      },
      {
        count: 6,
        effects: [on('tick', [st('might', 2), heal(6)], { when: [{ by: 'missingHpPct', min: 50 }] })],
        text: 'Every second while at or below half HP: gain 2 [Might] and heal 6.',
      },
    ],
  },
  {
    id: 'bulwark',
    name: 'Sootward',
    color: '#6f7b8a',
    blurb: 'Armor, barrier and thorns: let the dark break itself on you.',
    tiers: [
      {
        count: 2,
        stats: { armor: 12 },
        effects: [on('battleStart', [st('barrier', 15)])],
        text: '+12 Armor. Battle start: gain 15 [Barrier].',
      },
      {
        count: 4,
        stats: { thorns: 2 },
        effects: [on('hurt', [st('barrier', sc(10, ['stat:armor', 0.3]))], { icd: 0.5 })],
        text: '+2 [Thorns]. On hurt: gain 10 [Barrier], +30% of your Armor (once per 0.5s).',
      },
      {
        count: 6,
        effects: [on('tick', [proc(sc(0, ['self:barrier', 0.8], ['self:thorns', 3]), 'allEnemies')])],
        text: 'Every second: deal damage to all enemies equal to 80% of your [Barrier] plus three times your [Thorns].',
      },
    ],
  },
  {
    id: 'gloam',
    name: 'Gloamwing',
    color: '#6a5aa0',
    blurb: 'Blind them, slip the blow, and answer with the one that counts.',
    tiers: [
      { count: 2, stats: { crit: 8, dodge: 5 }, text: '+8 Crit, +5 Dodge.' },
      {
        count: 4,
        effects: [on('dodge', [proc(8), st('might', 2)])],
        text: 'On dodge: deal 8 damage to the attacker and gain 2 [Might].',
      },
      {
        count: 6,
        stats: { critDmg: 50 },
        effects: [on('crit', [st('blind', 1)], { icd: 4 }), on('dodge', [charge(0.3, 'all')])],
        text: '+50 Crit Damage. On crit: apply 1s [Blind] (once per 4s). On dodge: charge all your items 0.3s.',
      },
    ],
  },
  {
    id: 'rime',
    name: 'Rimebound',
    color: '#6aa7b8',
    blurb: 'Slow, weaken, expose. A thing that cannot move cannot snuff a flame.',
    tiers: [
      {
        count: 2,
        effects: [on('battleStart', [st('exposed', 5, 'allEnemies')])],
        text: 'Battle start: apply 5s [Exposed] to all enemies.',
      },
      {
        count: 4,
        effects: [on('hit', [proc(sc(0, ['targetDebuffs', 3]))], { icd: 0.5 })],
        text: 'On hit: deal 3 damage per debuff on the enemy (once per 0.5s).',
      },
      {
        count: 6,
        effects: [
          on('tick', [st('slow', 2), st('weak', 2), st('exposed', 2)], { every: 2, when: [{ by: 'targetDebuffs', min: 3 }] }),
        ],
        text: 'Every 2s: if the enemy has 3+ debuffs, apply 2s [Slow], 2s [Weak] and 2s [Exposed].',
      },
    ],
  },
  {
    id: 'tempest',
    name: 'Stormcoil',
    color: '#c2a23a',
    blurb: 'Haste, charge and sparks. Many small hands make quick work.',
    tiers: [
      { count: 2, stats: { haste: 12 }, text: '+12 Haste.' },
      {
        count: 4,
        effects: [on('itemUse', [proc(10, 'randomEnemy')], { every: 4 })],
        text: 'Every 4th item you use: deal 10 damage to a random enemy.',
      },
      {
        count: 6,
        stats: { haste: 10 },
        effects: [on('itemUse', [st('stun', 1), charge(1, 'all')], { every: 10, icd: 4 })],
        text: '+10 Haste. Every 10th item you use: apply 1s [Stun] and charge all your items 1s (once per 4s).',
      },
    ],
  },
  {
    id: 'vigil',
    name: 'The Vigil',
    color: '#d9c79a',
    blurb: 'The keepers of the flame: mend, cleanse, endure, and grow mighty by waiting.',
    tiers: [
      {
        count: 2,
        stats: { regen: 2 },
        effects: [on('battleStart', [st('regen', 5)])],
        text: '+2 Regen. Battle start: gain 5 [Regen].',
      },
      {
        count: 4,
        effects: [on('tick', [st('might', 1), cleanse(1)], { every: 2 })],
        text: 'Every 2s: gain 1 [Might] and cleanse 1 debuff.',
      },
      {
        count: 6,
        effects: [
          on('battleStart', [st('might', 6)]),
          on('tick', [proc(sc(0, ['self:might', 2]), 'allEnemies')]),
        ],
        text: 'Battle start: gain 6 [Might]. Every second: deal damage to all enemies equal to twice your [Might].',
      },
    ],
  },
];
