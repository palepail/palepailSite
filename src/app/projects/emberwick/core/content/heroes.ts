/**
 * Emberwick content — the six playable heroes.
 * Visual identities are fixed (the ids double as model keys).
 */
import type { HeroDef } from '../types';
import { ZERO_STATS } from '../types';
import { charge, mult, on, proc, sc, st, stat } from './fx';

export const HEROES: HeroDef[] = [
  {
    id: 'warden',
    name: 'Tallow',
    title: 'The Ashen Warden',
    specialty: 'Barrier and thorns',
    bio: 'A soot-black knight who stood a gate until the gate was gone. Now he carries what is left of it, and the lantern that hung above.',
    stats: { ...ZERO_STATS, maxHp: 120, attack: 3, armor: 8 },
    passive: {
      name: 'Soot Oath',
      text: 'Battle start: gain [Barrier] equal to 200% of your Armor. On hurt: gain 1 [Thorns] (up to 3 per battle).',
      effects: [
        on('battleStart', [st('barrier', sc(0, ['stat:armor', 2]))]),
        on('hurt', [st('thorns', 1)], { limit: 3 }),
      ],
    },
    startItems: ['lantern_mace', 'soot_buckler'],
    affinity: ['bulwark', 'vigil'],
  },
  {
    id: 'apothecary',
    name: 'Rue',
    title: 'The Rot Apothecary',
    specialty: 'Poison and potency',
    bio: 'She came down to cure the Wick. The Wick turned out to be a better teacher than a patient.',
    stats: { ...ZERO_STATS, maxHp: 115, attack: 1, potency: 40 },
    passive: {
      name: 'Lingering Dose',
      text: 'Whenever you apply a debuff: apply 4 [Poison] (once per 0.8s).',
      effects: [on('applyDebuff', [st('poison', 4)], { icd: 0.8 })],
    },
    startItems: ['censer', 'spore_pouch'],
    affinity: ['rot', 'rime'],
  },
  {
    id: 'pyre',
    name: 'Cinder',
    title: 'The Pyre Dancer',
    specialty: 'Burn, fast and fragile',
    bio: 'The last of a troupe that danced to keep the dark entertained. She has stopped trying to entertain it.',
    stats: { ...ZERO_STATS, maxHp: 100, attack: 2, haste: 15, dodge: 10 },
    passive: {
      name: 'Fan the Flames',
      text: "Every 3rd item you use: increase the enemy's [Burn] by 40% (once per 1.5s).",
      effects: [on('itemUse', [mult('burn', 1.4)], { every: 3, icd: 1.5 })],
    },
    startItems: ['flame_fans', 'tinderbox'],
    affinity: ['cinder', 'tempest'],
  },
  {
    id: 'duelist',
    name: 'Moth',
    title: 'The Moth Duelist',
    specialty: 'Crit, evasion, bleed',
    bio: 'A fencer who has never lost a bout and never once been seen to win one. There is only, afterwards, a body.',
    stats: { ...ZERO_STATS, maxHp: 95, attack: 3, crit: 8, dodge: 6 },
    passive: {
      name: 'Riposte',
      text: 'On dodge: charge all your items 0.3s. On crit: apply 2 [Bleed].',
      effects: [on('dodge', [charge(0.3, 'all')]), on('crit', [st('bleed', 2)])],
    },
    startItems: ['needle_rapier', 'moth_cloak'],
    affinity: ['gloam', 'sanguine'],
    unlock: { text: 'Reach round 8.', stat: 'bestRound', value: 8 },
  },
  {
    id: 'countess',
    name: 'Gloam',
    title: 'The Hollow Countess',
    specialty: 'Lifesteal, low-HP power',
    bio: 'Her house fell so long ago that she is the only one who remembers it stood. She drinks to its memory. Often.',
    stats: { ...ZERO_STATS, maxHp: 100, attack: 3, lifesteal: 8 },
    passive: {
      name: 'The Thirst',
      text: 'On hit: deal 1 damage per 12.5% HP you are missing. At half HP: gain +10 Lifesteal.',
      effects: [
        on('hit', [proc(sc(0, ['missingHpPct', 0.08]))]),
        on('lowHp', [stat('lifesteal', 10)]),
      ],
    },
    startItems: ['sickle', 'hollow_chalice'],
    affinity: ['sanguine', 'vigil'],
    unlock: { text: 'Defeat 2 bosses in total.', stat: 'bossKills', value: 2 },
  },
  {
    id: 'tinker',
    name: 'Soot',
    title: 'The Clockwork Tinker',
    specialty: 'Haste, charge, thrift',
    bio: 'Somebody wound it up and left. It has been making do ever since, and making change.',
    stats: { ...ZERO_STATS, maxHp: 110, attack: 3, haste: 10 },
    passive: {
      name: 'Stray Sparks',
      text: 'Every 3rd item you use: deal 5 damage to a random enemy, +1 per 10 Haste. +1 gold after every fight.',
      effects: [on('itemUse', [proc(sc(5, ['stat:haste', 0.1]), 'randomEnemy')], { every: 3 })],
      run: { income: 1 },
    },
    startItems: ['spark_coil', 'windup_key'],
    affinity: ['tempest', 'rime'],
    unlock: { text: 'Win 3 arena fights.', stat: 'pvpWins', value: 3 },
  },
];
