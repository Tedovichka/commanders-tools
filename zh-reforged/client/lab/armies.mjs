import { cases, spot } from './tour-deaths.mjs';
// The armies of the test by the number that the lobby gives them: their faction, and what a match begins with.
const list = [
	[2, 'FactionAmerica', '', 'America'], [3, 'FactionChina', '', 'China'], [4, 'FactionGLA', '', 'GLA'],
	[5, 'FactionAmericaSuperWeaponGeneral', 'SupW_', 'America'], [6, 'FactionAmericaLaserGeneral', 'Lazr_', 'America'], [7, 'FactionAmericaAirForceGeneral', 'AirF_', 'America'],
	[8, 'FactionChinaTankGeneral', 'Tank_', 'China'], [9, 'FactionChinaInfantryGeneral', 'Infa_', 'China'], [10, 'FactionChinaNukeGeneral', 'Nuke_', 'China'],
	[11, 'FactionGLAToxinGeneral', 'Chem_', 'GLA'], [12, 'FactionGLADemolitionGeneral', 'Demo_', 'GLA'], [13, 'FactionGLAStealthGeneral', 'Slth_', 'GLA'],
];
export const armies = Object.fromEntries(list.map(([number, faction, prefix, side]) => [number, {
	number, faction, prefix, side,
	center: `${prefix}${side}CommandCenter`,
	builder: `${prefix}${side === 'GLA' ? 'GLAInfantryWorker' : side + 'VehicleDozer'}`,
}]));

const kinds = {
	America: { tank: 'AmericaTankCrusader', foot: 'AmericaInfantryRanger', carrier: 'AmericaVehicleHumvee', gun: 'AmericaVehicleTomahawk' },
	China: { tank: 'ChinaTankBattleMaster', foot: 'ChinaInfantryRedguard', carrier: 'ChinaVehicleTroopCrawler', gun: 'ChinaVehicleInfernoCannon' },
	GLA: { tank: 'GLATankScorpion', foot: 'GLAInfantryRebel', carrier: 'GLAVehicleTechnical', gun: 'GLAVehicleScudLauncher' },
};
for (const army of Object.values(armies))
	for (const [kind, template] of Object.entries(kinds[army.side])) army[kind] = army.prefix + template;
for (const army of Object.values(armies))
	Object.assign(army, { flyer: { America: `${army.prefix}AmericaVehicleChinook`, China: `${army.prefix}ChinaVehicleHelix` }[army.side] });
for (const army of Object.values(armies))
	Object.assign(army, { jet: { America: `${army.prefix}AmericaJetRaptor`, China: `${army.prefix}ChinaJetMIG` }[army.side], copter: army.side === 'America' ? `${army.prefix}AmericaVehicleComanche` : undefined });
Object.assign(armies[7], { tank: 'AirF_AmericaVehicleHumvee' });
Object.assign(armies[8], { gun: 'Tank_ChinaTankGattling' });
Object.assign(armies[9], { tank: 'Infa_ChinaTankGattling', foot: 'Infa_ChinaInfantryMiniGunner' });
for (const army of Object.values(armies))
	Object.assign(army, {
		rocket: army.prefix + { America: 'AmericaInfantryMissileDefender', China: 'ChinaInfantryTankHunter', GLA: 'GLAInfantryTunnelDefender' }[army.side],
		extra: army.prefix + { America: 'AmericaVehicleComanche', China: 'ChinaVehicleNukeLauncher', GLA: 'GLAVehicleRocketBuggy' }[army.side],
	});
// The starts of Tournament Desert are 1519 apart: where a thing stands on the enemy's side that is 650 from the player.
export const NEAR = 1519 - 650;

// The positions of a tour are from the start of the player: x towards the middle of the map, y to the left of that.
// What a tour begins with beside the command center: [slot, template, x, y, veterancy, health].
export const setups = {
	probe: (army) => [...Array(5).keys()].map((i) => [0, army.builder, 150, -100 + i * 50]),
	// an army and what it meets: a building of the enemy without guns, far enough that nobody fires by themselves
	orders: (army, enemy) => [
		[0, army.builder, 150, 220], [0, army.builder, 150, 260],
		...[0, 1, 2, 3].map((i) => [0, army.tank, 230, -90 + i * 40]),
		...[0, 1, 2, 3].map((i) => [0, army.foot, 180, -90 + i * 25]),
		[0, army.carrier, 230, 90], [0, army.gun, 230, 140],
		[0, army.prefix + army.side + (army.side === 'GLA' ? 'Barracks' : 'PowerPlant'), 0, -260, 0, 0.5],
		[1, enemy.prefix + enemy.side + (enemy.side === 'GLA' ? 'SupplyStash' : 'SupplyCenter'), NEAR, 0],
	],
	// what each side sees: units and builders spread over the hills and the flat between the two starts, buildings among them
	sight: (army, enemy) => {
		const list = [];
		const kinds = [army.tank, army.foot, army.carrier, army.builder, army.foot];
		for (let i = 0; i < 60; i++) list.push([0, kinds[i % 5], 60 + (i * 397) % 1300, -640 + (i * 211) % 1280]);
		for (const [x, y] of [[250, -300], [260, 320], [560, 40], [820, -420]]) list.push([0, `${army.prefix}${army.side}${army.side === 'GLA' ? 'Barracks' : 'PowerPlant'}`, x, y]);
		return list;
	},
	speed: (army) => [[0, army.tank, 200, 0]],
	resize: (army) => [[0, army.tank, 200, 0], [0, army.builder, 150, 60]],
	// one of each kind, on the flat right of the start of Tournament Desert, which has no road
	drive: (army) => [[0, army.tank, -40, -200], [0, army.foot, -40, -260], [0, army.carrier, -40, -320], [0, army.gun, -40, -380]],
	fly: (army) => [
		...(army.flyer ? [[0, army.flyer, -40, -200]] : []), ...(army.copter ? [[0, army.copter, -40, -320]] : []),
		...(army.jet ? [[0, `${army.prefix}${army.side}Airfield`, -60, 420], [0, `${army.prefix}${army.side}PowerPlant`, -300, 0], [0, `${army.prefix}${army.side}PowerPlant`, -300, 160]] : []),
	],
	// what fires shells and missiles, each in its range of a building of the enemy without guns, on the plain east of the start
	shots: (army, enemy) => {
		const from = (x, y) => [1519 - x, -6 - y];
		return [
			[1, `${enemy.prefix}${enemy.side}${enemy.side === 'GLA' ? 'ArmsDealer' : 'WarFactory'}`, ...from(330, -320)],
			[0, army.gun, 40, -320], [0, army.tank, 220, -280], [0, army.rocket, 200, -340],
			...(army.extra ? [[0, army.extra, ...(army.side === 'China' ? [60, -260] : [190, -220])]] : []),
		];
	},
	// what tour-deaths.mjs hits, one unit for each case
	deaths: (army) => [
		...cases(army).map(([, kind, , goes], i) => [0, army[kind], ...spot(i, goes)]),
		...(army.jet ? [[0, `${army.prefix}${army.side}Airfield`, -60, 420], [0, `${army.prefix}${army.side}PowerPlant`, -300, 0], [0, `${army.prefix}${army.side}PowerPlant`, -300, 160]] : []),
	],
	// what tour-looks.mjs shows: a bunker that sees the enemy, a helicopter with soldiers beside it, tanks for a tank of the enemy
	looks: (army, enemy) => {
		const from = (x, y) => [1519 - x, -6 - y];
		return [
			[0, 'ChinaBunker', 330, -330], ...[0, 1, 2, 3].map((i) => [0, army.foot, 270, -370 + i * 25]), ...[0, 1, 2].map((i) => [1, enemy.builder, ...from(440, -380 + i * 50)]),
			...(army.flyer ? [[0, army.flyer, 120, 330], ...[0, 1, 2, 3].map((i) => [0, army.foot, 60, 290 + i * 25])] : []),
			...[0, 1, 2, 3].map((i) => [0, army.tank, 160, -60 + i * 40]), [1, enemy.tank, ...from(420, 0), 0, 0.4],
		];
	},
	// what drives, walks and flies, at the start and over open ground
	motion: (army, enemy) => [
		...[0, 1, 2].map((i) => [0, army.tank, 200, -40 + i * 40]),
		...[0, 1, 2].map((i) => [0, army.foot, 150, -40 + i * 25]),
		[0, army.builder, 150, 160],
		...(army.flyer ? [0, 1].map((i) => [0, army.flyer, 120, -160 + i * 60]) : []),
	],
	// every power of the general and of the buildings that have one, and something of the enemy to use it on
	powers: (army, enemy) => {
		const own = army.prefix + army.side, his = enemy.prefix + enemy.side;
		const base = { America: ['PowerPlant', 'PowerPlant', 'ParticleCannonUplink', 'StrategyCenter', 'Airfield', 'PowerPlant', 'PowerPlant'], China: ['PowerPlant', 'PowerPlant', 'NuclearMissileLauncher', 'PropagandaCenter', 'Airfield', 'PowerPlant'], GLA: ['ScudStorm', 'Palace', 'BlackMarket'] }[army.side];
		return [
			...base.map((name, i) => [0, own + name, -260 + (i % 2) * 520, -260 + Math.floor(i / 2) * 260]),
			[0, army.builder, 150, 220],
			...[0, 1, 2].map((i) => [0, army.tank, 200, -40 + i * 40, 0, 0.4]),
			...[0, 1, 2].map((i) => [1, enemy.tank, NEAR - 60, -40 + i * 40]),
			...[0, 1, 2].map((i) => [1, enemy.foot, NEAR - 100, -40 + i * 25]),
			[1, his + (enemy.side === 'GLA' ? 'SupplyStash' : 'SupplyCenter'), NEAR + 60, 0],
			[1, his + 'Barracks', NEAR + 60, 160],
		];
	},
	// Tournament Desert only, the enemy's things by the start of the player: the hill west of the start (y 600 and
	// further) with a tank below and one above, each with a target on the other side of the slope
	slope: (army, enemy) => {
		const from = (x, y) => [1519 - x, -6 - y], stash = `${enemy.prefix}${enemy.side}${enemy.side === 'GLA' ? 'SupplyStash' : 'SupplyCenter'}`;
		return [
			[0, army.gun, 36, 205], [1, stash, ...from(36, 715)],
			[0, army.gun, 556, 805], [1, stash, ...from(556, 305)],
			[0, army.gun, -164, 5], [1, stash, ...from(-164, 455)],
		];
	},
	// two barracks and a house of the map that a carrier each sees until it leaves; the barracks to the left falls then
	fog: (army, enemy) => {
		const from = (x, y) => [1519 - x, -6 - y], barracks = `${enemy.prefix}${enemy.side}Barracks`;
		const capturer = army.side === 'China' ? `${army.prefix}ChinaInfantryBlackLotus` : army.foot;
		return [
			[1, barracks, ...from(420, 330), 0, 0.2], [0, army.carrier, 330, 330], [0, capturer, -250, 200],
			[1, barracks, ...from(420, -330)], [0, army.carrier, 330, -330], [0, capturer, -250, -200],
			[0, army.carrier, 560, -200], [0, army.foot, 200, -200], [0, army.tank, 60, 300],
			[1, 'GLAScudStorm', 100, 0],
		];
	},
	// a tank that guards its place, and an enemy behind the war factory beside it
	guard: (army, enemy) => {
		const from = (x, y) => [1519 - x, -6 - y];
		return [
			[0, army.tank, 200, 330], [0, `${army.prefix}${army.side}${army.side === 'GLA' ? 'ArmsDealer' : 'WarFactory'}`, 300, 330],
			[1, 'GLAVehicleRadarVan', ...from(395, 330)],
		];
	},
	// helicopters over a few soldiers, for the sight from the air
	air: (army) => [
		...[0, 1, 2, 3, 4].map((i) => [0, `${army.prefix}AmericaVehicleChinook`, 150 + i * 90, -200 + i * 100]),
		[0, army.foot, 500, -350], [0, army.foot, 700, 300], [0, army.carrier, 400, 420],
	],
	// two fire bases of the enemy that reach further than the three soldiers see
	fire: (army) => [
		[0, army.foot, 379, -20], [0, army.foot, 379, 20], [0, army.foot, 379, 0],
		[1, 'AmericaFireBase', 900, 0], [1, 'AmericaFireBase', 900, 80],
	],
	menus: () => [],
	ally: () => [],
	pause: (army) => [0, 1, 2, 3].map((i) => [0, army.tank, 150, -60 + i * 45]),
	tech: (army) => [...Array(5).keys()].map((i) => [0, army.builder, 150, -100 + i * 50]),
	// builders and the buildings that make things; the rest the tour places itself
	economy: (army, enemy) => [
		...[0, 1, 2].map((i) => [0, army.builder, 200, -60 + i * 60]),
		[0, `${army.prefix}${army.side}Barracks`, 40, -260],
		...(army.side === 'GLA' ? [] : [[0, `${army.prefix}${army.side}PowerPlant`, -120, -200], [0, `${army.prefix}${army.side}PowerPlant`, -120, 200]]),
		[0, army.carrier, 330, -330], [0, army.tank, 330, 330],
		// it sees a pile that begins with less than it can hold
		[0, army.carrier, -230, -640],
		// of the enemy: what a soldier meets on the way to the rally point, and a crate that lies for a tank
		[1, 'GLAVehicleRadarVan', 2 * 760 - 120, 430], [1, 'SalvageCrate', 2 * 760 - 180, -420],
		// the Combat Chinook asks for it
		...(army.prefix === 'AirF_' ? [[0, 'AirF_AmericaWarFactory', -120, -480]] : []),
	],
	// nothing but the enemy, who builds (MORE_OPTIONS of the server: FW=2, no fog)
	plans: () => [],
	// two small armies that meet, and what holds men: an Emperor or Overlord with a bunker, a carrier
	battle: (army, enemy) => [
		...[0, 1, 2, 3].map((i) => [0, army.tank, 230, -90 + i * 40, i === 0 ? 3 : 0]),
		...[0, 1, 2, 3, 4].map((i) => [0, army.foot, 180, -90 + i * 25, i === 0 ? 3 : 0]),
		[0, army.gun, 180, 90],
		...(army.side === 'China' ? [[0, `${army.prefix}ChinaTank${army.prefix === 'Tank_' ? 'Emperor' : 'Overlord'}`, 60, -260], ...[0, 1, 2].map((i) => [0, army.foot, 0, -290 + i * 25])] : []),
		...(army.side === 'GLA' ? [] : [[0, `${army.prefix}${army.side}PowerPlant`, -180, -260]]),
		...[0, 1, 2, 3].map((i) => [1, enemy.tank, NEAR - 60, -90 + i * 40, 0, 0.6]),
		...[0, 1, 2, 3].map((i) => [1, enemy.foot, NEAR - 120, -60 + i * 25]),
		[1, enemy.carrier, NEAR, 100], [1, enemy.prefix + enemy.side + 'Barracks', NEAR + 90, 0, 0, 0.3],
	],
	// what acts without an order: a laser against the missiles of the enemy, an ambulance beside poison, a horde and those
	// around it, a mob, a pile with a gatherer
	habits: (army, enemy) => {
		const from = (x, y) => [1519 - x, -6 - y], own = army.prefix + army.side;
		return [
			...(army.side === 'America' ? [[0, `${army.prefix}AmericaTankPaladin`, -40, -420], ...[0, 1, 2, 3].map((i) => [1, enemy.rocket, ...from(360, -470 + i * 30)]),
				[0, `${army.prefix}AmericaVehicleMedic`, 120, 380], [1, 'PoisonFieldAnthraxBomb', ...from(480, 380)], [0, `${army.prefix}AmericaPowerPlant`, -180, -260]] : []),
			...(army.side === 'China' ? [...[0, 1, 2, 3, 4, 5].map((i) => [0, army.foot, 60 + (i % 3) * 14, -420 + (i >> 1) * 14]), ...[0, 1, 2].map((i) => [0, army.foot, 124, -440 + i * 25]),
				[0, `${army.prefix}ChinaPowerPlant`, -180, -260]] : []),
			...(army.side === 'GLA' ? [[0, `${army.prefix}GLAInfantryAngryMobNexus`, 100, -90]] : []),
			[0, own + (army.side === 'GLA' ? 'SupplyStash' : 'SupplyCenter'), -60, 330],
		];
	},
	// a vehicle that poses as another: the player's own beside a builder of the enemy, or the enemy's beside the player's
	disguise: (army, enemy) => {
		const from = (x, y) => [1519 - x, -6 - y];
		return army.side === 'GLA' ? [[0, `${army.prefix}GLAVehicleBombTruck`, -40, -300], [1, enemy.builder, ...from(110, -300)]]
			: [[0, army.builder, -40, -300], [1, `${enemy.prefix}GLAVehicleBombTruck`, ...from(110, -300)]];
	},
	select: (army) => [
		[0, `${army.prefix}GLAInfantryAngryMobNexus`, 230, -90], [0, `${army.prefix}GLAVehicleCombatBike`, 200, 90], [0, `${army.prefix}GLAInfantryTunnelDefender`, 150, 90],
		[0, 'FakeGLABarracks', 0, -260],
	],
	// what the game tells the owner of a building: soldiers of the enemy come from the map's far side of it
	warned: (army, enemy) => [
		[0, `${army.prefix}${army.side}PowerPlant`, 60, 220],
		[0, `${army.prefix}${army.side}Barracks`, 0, -260], [0, `${army.prefix}${army.side}WarFactory`, 220, -260], [0, `${army.prefix}${army.side}SupplyCenter`, 260, 60],
		[1, `${enemy.prefix}GLAInfantryRebel`, 1519 - 80, -6 + 330], [1, `${enemy.prefix}GLAInfantrySaboteur`, 1519 - 330, -6 + 340], [1, 'Slth_GLAInfantrySaboteur', 1519 - 400, -6 + 300],
	],
	// the orders that Zero Hour has not: a tank of the enemy that soldiers see and do not reach, a barracks, a carrier
	extra: (army, enemy) => [
		[0, army.builder, 150, 220],
		...[0, 1, 2, 3].map((i) => [0, army.foot, 200, -90 + i * 25]),
		[0, army.carrier, 230, 90], [0, army.tank, 230, 140],
		...(army.side === 'GLA' ? [] : [[0, `${army.prefix}${army.side}PowerPlant`, -150, -260]]),
		[0, `${army.prefix}${army.side}Barracks`, 0, -260],
	],
};

// The strikes of tour-deaths.mjs by the control group that they hit: what, the share of the health, the degrees from the
// nose and the shock wave (AuthoritativeServer.cpp, "strike").
export const strikes = { 1: 'shell 5 0 0', 2: 'shell 5 90 0', 3: 'bullet 5 0 0', 4: 'blast 5 90 0', 5: 'fire 5 0 0', 6: 'blast 5 90 30', 7: 'blast 0.1 90 30' };

// What the scenario orders the units of a slot: [slot, line of the scenario] (AuthoritativeServer.cpp, applyScenario).
export const orders = {
	warned: [[1, 'upgrade Upgrade_InfantryCaptureBuilding 2'], [1, 'capture 32 GLAInfantryRebel ChinaBarracks'], [1, 'enter 50 GLAInfantrySaboteur ChinaWarFactory'], [1, 'enter 50 Slth_GLAInfantrySaboteur ChinaSupplyCenter']],
	fog: [[1, 'power 28 GLAScudStorm 1099 -336 20']],
	disguise: (army, enemy) => (army.side === 'GLA' ? [] : [[1, `disguise 45 ${enemy.prefix}GLAVehicleBombTruck ${army.builder}`]]),
	deaths: Object.entries(strikes).map(([group, strike]) => [0, `strike ${group} ${strike}`]),
};

// The scenario of our server (AuthoritativeServer.cpp) for a tour: node armies.mjs <tour> <army> <army of the enemy> <money>
if (process.argv[1] && process.argv[1].endsWith('armies.mjs')) {
	const [tour, own, enemy, money] = process.argv.slice(2);
	const lines = [];
	let id = 0;
	for (const slot of [0, 1]) {
		const army = armies[slot ? enemy : own];
		const east = slot ? 1.5708 : -1.5708;	// as their engine sets it down; the angle is from the way to the middle
		lines.push(`slot ${slot}`, 'origin start', ...(tour === 'powers' && !slot ? ['charge 1 2'] : []), `money ${slot ? 5000 : money}`, ...(slot ? [] : ['rank 5', 'sciencePurchasePoints 20']), `object ${army.center} 0 0 0 0 1 0 -1 ${++id} 0 -`);
		// a computer that has nothing sells its command center, and the match ends; in their engine nobody plays the enemy either
		if (slot && tour !== 'plans') lines.push('idle');
		if (slot) for (const y of [-60, 0, 60]) lines.push(`object ${army.builder} 150 ${y} 0 0 1 0 -1 ${++id} 0 -`);
		for (const [s, template, x, y, veterancy = 0, health = 1] of setups[tour](armies[own], armies[enemy]))
			if (s === slot)
				lines.push(`object ${template} ${x} ${y} 0 ${east} ${health} ${veterancy} -1 ${++id} 0 -`);
		const told = typeof orders[tour] === 'function' ? orders[tour](armies[own], armies[enemy]) : orders[tour] || [];
		for (const [s, line] of told) if (s === slot) lines.push(line);
	}
	console.log(lines.join('\n'));
}
