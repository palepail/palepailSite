# Potion Crawl painted art: prompt sheet

Everything Potion Crawl shows as an emoji can be replaced with painted art. Add images one at a time, in any order: anything still missing keeps its emoji.

## How to add art

1. Make or find the image. The **key** in the tables below is its file name: the key `relics/emberCore` goes in `src/resources/potion-crawl/art/relics/emberCore.webp`.
2. Export a **square image with a transparent background**: **256×256** for icons, **512×512** for scenes. WebP is smallest; PNG works too.
3. Run `npm run crawl-art`. It updates the list of images the game knows about, and warns about misspelt file names.
4. Commit the images and the regenerated `art-manifest.ts`.

## Style guide (use for every prompt)

Start each prompt with the shared style, so the whole set looks like one family:

```text
hand-painted fantasy game icon, gouache and watercolour brushwork with visible strokes, rich saturated colour, soft warm rim light, single subject centred and filling the frame, three-quarter view, plain flat dark background, no text, no border, no frame
```

Then add the **subject** from the tables. Tips for a consistent set:

- Generate at 1024×1024 or 512×512, remove the background (most tools have a background remover), then scale down to 256×256.
- Keep one style reference image or seed for the whole set (for example Midjourney's `--sref`, or the same seed in Stable Diffusion).
- Check each icon at small size: relics show at about 32 px and enemies at about 48 px. Bold silhouettes and strong colour read best.
- Add the area mood (listed in each enemy section) to enemy prompts, so each area feels distinct.
- If you use a generator or an asset pack, check its licence allows use on your site.

**Total: 99 images**: 6 characters, 6 potions, 30 enemies, 34 relics, 6 rewards, 6 map rooms, 7 events and 4 scenes.

A good first batch is the six characters and the Cellar enemies: they're on screen in the first minute of every run.

## Characters (256×256)

Portrait busts of the playable alchemists, facing slightly right, surrounded by their element.

| Key | Character | Now | Subject |
|---|---|---|---|
| `characters/fire` | Ember, the Pyromancer | 🧙‍♀️ | portrait bust of Ember, a pyromancer, wreathed in fire magic; signature spell Fireball (huge fire damage to your target, ignoring armor) |
| `characters/frost` | Rime, the Cryomancer | 🧝 | portrait bust of Rime, a cryomancer, wreathed in frost magic; signature spell Blizzard (frost damage to every enemy and delays all their attacks 2 turns) |
| `characters/venom` | Thorn, the Venomancer | 🧌 | portrait bust of Thorn, a venomancer, wreathed in venom magic; signature spell Plague (heavily poisons every enemy) |
| `characters/arcane` | Vex, the Arcanist | 🧙 | portrait bust of Vex, a arcanist, wreathed in arcane magic; signature spell Arcane Storm (arcane damage to every enemy) |
| `characters/heal` | Sage, the Apothecary | 🧝‍♀️ | portrait bust of Sage, a apothecary, wreathed in healing magic; signature spell Lifebloom (heals you a lot, and hits every enemy for half as much) |
| `characters/ward` | Bastion, the Warden | 💂 | portrait bust of Bastion, a warden, wreathed in ward magic; signature spell Shield Bash (hits your target for your shield plus a bonus, using up half the shield) |

## Potions (256×256)

The six potions, matching their shape and colour on the board. They're used in the guide and on the character cards (the 3D potions on the board stay as they are for now).

| Key | Potion | Now | Subject |
|---|---|---|---|
| `potions/fire` | Fire | 🔥 | a glass round flask of glowing fire liquid (colour #ff5b3a), cork stopper |
| `potions/frost` | Frost | ❄️ | a glass tall vial of glowing frost liquid (colour #4fc8ff), cork stopper |
| `potions/venom` | Venom | 🐍 | a glass cone flask of glowing venom liquid (colour #7fdc4a), cork stopper |
| `potions/arcane` | Arcane | 🔮 | a glass teardrop of glowing arcane liquid (colour #b18cff), cork stopper |
| `potions/heal` | Healing | 💗 | a glass heart bottle of glowing healing liquid (colour #ff7ab8), cork stopper |
| `potions/ward` | Ward | 🛡️ | a glass crystal of glowing ward liquid (colour #aeb7c4), cork stopper |

## Enemies: The Cellar (256×256)

Area mood to add to each prompt: *damp stone cellar, warm candlelight, earthy browns and amber*.

| Key | Enemy | Rank | Now | Subject |
|---|---|---|---|---|
| `enemies/bat` | Cave Bat | enemy | 🦇 | cave bat |
| `enemies/slime` | Bog Slime | enemy | 🟢 | bog slime |
| `enemies/rat` | Cellar Rat | enemy | 🐀 | cellar rat |
| `enemies/spore` | Sporecap | enemy | 🍄 | sporecap, oozes sludge |
| `enemies/snail` | Shell Snail | enemy | 🐌 | shell snail, hides in a hard shell |
| `enemies/ratking` | Rat King | elite | 🐁 | rat king, a hulking elite version |
| `enemies/ooze` | Great Ooze | elite | 🫠 | great ooze, oozes sludge, a hulking elite version |
| `enemies/bigsnail` | Armored Snail | elite | 🐚 | armored snail, hides in a hard shell, a hulking elite version |
| `enemies/cauldron` | Cauldron King | boss | 👑 | cauldron king, oozes sludge, an imposing boss, larger and more ornate |

## Enemies: The Flooded Crypt (256×256)

Area mood to add to each prompt: *flooded crypt, cold teal water light, slate blues and verdigris green*.

| Key | Enemy | Rank | Now | Subject |
|---|---|---|---|---|
| `enemies/imp` | Ember Imp | enemy | 👺 | ember imp |
| `enemies/spider` | Vial Spider | enemy | 🕷️ | vial spider, spins webs |
| `enemies/wraith` | Bottle Wraith | enemy | 👻 | bottle wraith, oozes sludge |
| `enemies/wisp` | Frost Wisp | enemy | 💠 | frost wisp |
| `enemies/vampire` | Vampire Bat | enemy | 🦇 | vampire bat, drains life (vampiric) |
| `enemies/octopus` | Ink Octopus | enemy | 🐙 | ink octopus, squirts ink |
| `enemies/toad` | Venom Toad | enemy | 🐸 | venom toad, venomous |
| `enemies/golem` | Clay Golem | elite | 🗿 | clay golem, armored, a hulking elite version |
| `enemies/lich` | Drowned Lich | elite | 💀 | drowned lich, oozes sludge, a hulking elite version |
| `enemies/witch` | Hex Witch | boss | 🧙‍♂️ | hex witch, oozes sludge, armored, an imposing boss, larger and more ornate |
| `enemies/jester` | Grinning Jester | boss | 🃏 | grinning jester, a grinning trickster who plays tricks with potions, an imposing boss, larger and more ornate |

## Enemies: The Alchemist's Sanctum (256×256)

Area mood to add to each prompt: *alchemist's sanctum, arcane violet glow and gold highlights*.

| Key | Enemy | Rank | Now | Subject |
|---|---|---|---|---|
| `enemies/mercury` | Quicksilver | enemy | 🪩 | quicksilver |
| `enemies/homunculus` | Homunculus | enemy | 🧟 | homunculus |
| `enemies/shade` | Shade | enemy | 🌑 | shade, oozes sludge |
| `enemies/glass` | Glass Golem | enemy | 🧊 | glass golem, armored |
| `enemies/leech` | Blood Leech | enemy | 🪱 | blood leech, drains life (vampiric) |
| `enemies/plague` | Plague Moth | enemy | 🦋 | plague moth, venomous |
| `enemies/chimera` | Gilded Chimera | elite | 🦁 | gilded chimera, a hulking elite version |
| `enemies/eye` | Watching Eye | elite | 👁️ | watching eye, a hulking elite version |
| `enemies/kraken` | Abyssal Kraken | elite | 🦑 | abyssal kraken, spins webs, squirts ink, a hulking elite version |
| `enemies/drake` | Alembic Drake | boss | 🐉 | alembic drake, oozes sludge, armored, an imposing boss, larger and more ornate |

## Relics (256×256)

Single magical objects on their own. Boss relics should look rarer, with gold trim and a stronger glow.

| Key | Relic | Now | Effect (for reference) |
|---|---|---|---|
| `relics/emberCore` | Ember Core | 🔥 | Fire potions deal +1 damage. Stacks. |
| `relics/frostCrown` | Frost Crown | ❄️ | Each freeze delays attacks 1 more turn. |
| `relics/viperFang` | Viper Fang | 🐍 | Venom potions poison +1. Stacks. |
| `relics/runeStone` | Rune Stone | 🪨 | Arcane potions deal +1 damage. Stacks. |
| `relics/bulwark` | Bulwark | 🛡️ | Ward potions give +1 shield. |
| `relics/manaPrism` | Mana Prism | 🔮 | Arcane potions charge your ability 50% faster. |
| `relics/cascadeCharm` | Cascade Charm | 🌊 | Each cascade multiplies effects by +50% instead of +25%. |
| `relics/volatileGlove` | Volatile Glove | 🧤 | Specials going off deal 4 damage to every enemy. |
| `relics/vampiricVial` | Vampiric Vial | 🩸 | Heal 1 for every 5 damage you deal. |
| `relics/thickGlass` | Thick Glass | 🧱 | Enemy attacks deal 2 less damage. |
| `relics/secondWind` | Second Wind | 🪽 | Survive one killing blow with half your HP. Used up when it saves you. |
| `relics/philosophersStone` | Philosopher's Stone | 💎 | Your special ability is 50% stronger. |
| `relics/deepFlask` | Deep Flask | 🧪 | Healing potions heal +1. |
| `relics/luckyCoin` | Lucky Coin | 🪙 | Gain 50% more gold. |
| `relics/prism` | Split Prism | 🌈 | Hitting a weakness deals double damage instead of +50%. |
| `relics/fireLens` | Ember Lens | 🏮 | Fire potions drop 25% more often. |
| `relics/frostLens` | Frost Lens | 🧊 | Frost potions drop 25% more often. |
| `relics/venomLens` | Venom Lens | 🌿 | Venom potions drop 25% more often. |
| `relics/arcaneLens` | Arcane Lens | ✨ | Arcane potions drop 25% more often. |
| `relics/kindling` | Kindling | 🪵 | Fire potions also scorch every other enemy for 1 each. |
| `relics/thornedBuckler` | Thorned Buckler | 🌵 | A quarter of the damage your shield blocks is thrown back at the attacker. |
| `relics/sludgeSponge` | Sludge Sponge | 🧽 | Each sludge you clear deals 3 damage to your target. |
| `relics/hourglass` | Hourglass | ⏳ | Enemies start every fight 1 turn slower. |
| `relics/manaSiphon` | Mana Siphon | 🔋 | Each enemy you defeat charges your special bar by 3. |
| `relics/wardingCharm` | Warding Charm | 📿 | Start every fight with 6 extra shield. |
| `relics/refractor` | Refractor | 🔆 | Potions destroyed by lasers and elixirs count double. |
| `relics/kaleidoscope` | Kaleidoscope | 🪩 | Volatile potions turn rainbow and match with any potion around them. |
| `relics/miasma` | Miasma (boss) | ☁️ | Venom potions also poison every other enemy for half as much. |
| `relics/contagion` | Contagion (boss) | 🦠 | When a poisoned enemy dies, its remaining poison spreads to every other enemy. |
| `relics/overflowChalice` | Overflowing Chalice (boss) | 🏆 | Healing can raise your HP up to 50% past its max. The extra fades after each fight. |
| `relics/aegisMantle` | Aegis Mantle (boss) | 🧥 | Your shield fades half as fast, so more carries over to the next turn. |
| `relics/wellspring` | Wellspring (boss) | ⛲ | Your special bar keeps its charge between fights. |
| `relics/starburstCore` | Starburst Core (boss) | 💥 | Volatile potions (from matching 4) also fire diagonal lasers. |
| `relics/chaosOrb` | Chaos Orb (boss) | 🌀 | Matching 5 shuffles the board and hits every enemy for 8. |

## Rewards (256×256)

| Key | Reward | Now | Subject |
|---|---|---|---|
| `rewards/heal` | Healing draught | 💗 | a small heart-shaped bottle of pink healing draught |
| `rewards/vitality` | Vitality tonic | ❤️ | a red tonic bottle with a glowing heart emblem |
| `rewards/gold` | Coin purse | 🪙 | a leather coin purse spilling gold coins |
| `rewards/charge` | Charged Crystal | ⚡ | a crackling violet crystal humming with lightning |
| `rewards/barrier` | Barrier Flask | 🫧 | a flask containing a shimmering protective bubble |
| `rewards/focus` | Focus Rune | 🎯 | a carved rune stone with a glowing target sigil |

## Map rooms (256×256)

Small emblems drawn inside the map's circles, so keep them simple and bold.

| Key | Room | Now | Subject |
|---|---|---|---|
| `map/fight` | Fight | ⚔️ | two crossed swords |
| `map/elite` | Elite fight | 💀 | a horned skull |
| `map/event` | Unknown room | ❓ | a glowing question-mark sigil on old parchment |
| `map/shop` | Shop | 💰 | a merchant's sack of coins |
| `map/rest` | Rest stop | 🏕️ | a small campfire with a bedroll |
| `map/boss` | Boss | 👑 | an ornate dark crown |

## Events (256×256)

| Key | Event | Now | Scene text (for reference) |
|---|---|---|---|
| `events/cauldron` | Bubbling Cauldron | ⚗️ | An unattended cauldron bubbles away, giving off a sweet, strange smell. |
| `events/alchemist` | Trapped Alchemist | 🧑‍🔬 | An old alchemist is pinned under a fallen shelf. "Help me, and I'll make it worth your while!" |
| `events/shrine` | Dusty Shrine | 🕯️ | A small shrine to a forgotten patron of brewers. A bowl waits for offerings. |
| `events/chest` | Ornate Chest | 🧰 | A gilded chest sits alone in the middle of the room. It seems to be… breathing? |
| `events/pool` | Sludge Pool | 🫧 | Something glints at the bottom of a pool of foul-smelling sludge. |
| `events/gambler` | Ghostly Gambler | 🎲 | A translucent figure shuffles cards. "Care for a little wager, traveller?" |
| `events/fountain` | Fountain of Clarity | ⛲ | Clear water flows from a carved stone basin, humming with power. |

## Scenes (512×512)

Larger pictures on full-screen moments.

| Key | Screen | Now | Subject |
|---|---|---|---|
| `scenes/victory` | Run won | 🏆 | a golden trophy cup overflowing with glowing potions |
| `scenes/rest` | Rest stop | 🏕️ | a cosy campfire in a cellar alcove, bedroll and kettle |
| `rest/sleep` | Rest: sleep | 😴 | a sleeping alchemist curled up by the fire |
| `rest/train` | Rest: train | 🏋️ | an alchemist practising spellcasting, sparks flying |
