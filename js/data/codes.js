// Trouble code meanings, written short and in plain English, with real part names.
// level: 'yellow' = look at soon, 'red' = stop driving / fix now.
// Map spots use the top-view car picture (320 x 420, front at the top, driver side on the left).

const EVAP_FIXES = [
  { name: 'Gas cap', note: 'Check the seal and tighten until it clicks. Replace if the seal is worn.', tag: 'easy', spot: { cx: 232, cy: 322, r: 18 }, where: 'Behind the fuel door, back of the car on the passenger side.' },
  { name: 'Purge valve (canister purge solenoid)', note: 'Can stick open. A common failure on Nissans.', tag: 'moderate', spot: { cx: 180, cy: 104, r: 18 }, where: 'Under the hood, on top of the engine, with a hose and a plug going to it.' },
  { name: 'EVAP hoses', note: 'Look for cracks or loose connections between the tank, canister and engine.', tag: 'moderate', hose: true, where: 'Hoses run under the car from the gas tank up to the engine.' },
  { name: 'Canister vent valve', note: 'On the charcoal canister. Dirt and rust can make it stick.', tag: 'moderate', spot: { cx: 160, cy: 358, r: 24 }, where: 'Under the back of the car, near the gas tank. Easiest to see with the car raised.' },
  { name: 'Smoke test', note: 'If it is none of the above, smoke test the EVAP system to find the leak.', tag: 'shop' },
];

const EVAP_EFFECTS = [
  { ok: true, name: 'Driving', note: 'No effect. Safe to drive as normal.' },
  { ok: true, name: 'Power and gas mileage', note: 'No real change.' },
  { ok: false, name: 'Smell', note: 'Possible faint fuel smell, mostly after filling up.' },
];

// Approximate coil positions on the VQ35DE (rear bank 1-3-5, front bank 2-4-6, #1 at the passenger side).
const COIL = {
  1: { cx: 186, cy: 100 }, 3: { cx: 160, cy: 100 }, 5: { cx: 134, cy: 100 },
  2: { cx: 186, cy: 62 }, 4: { cx: 160, cy: 62 }, 6: { cx: 134, cy: 62 },
};

function misfire(cyl) {
  const where = cyl
    ? `Cylinder ${cyl} is on the ${cyl % 2 ? 'back row (near the windshield)' : 'front row (near the radiator)'}, ${cyl <= 2 ? 'passenger end' : cyl <= 4 ? 'middle' : 'driver end'}. The coil is under the plastic engine cover.`
    : 'The six coils sit on top of the engine, under the plastic cover.';
  return {
    title: cyl ? `Misfire on cylinder ${cyl}` : 'Misfires on more than one cylinder',
    sub: 'Ignition / fuel · engine is skipping',
    detail: cyl
      ? `Cylinder ${cyl} is not firing every time. Can make the engine shake, and can overheat the catalytic converter if ignored.`
      : 'More than one cylinder is skipping. Look for a shared cause: fuel, vacuum leak, or a bad batch of gas.',
    level: 'red',
    safe: 'Drive gently and get it fixed soon. If the engine light is flashing, pull over and stop.',
    effects: [
      { ok: false, name: 'Driving', note: 'Shaking at idle, weak when you press the gas.' },
      { ok: false, name: 'Catalytic converter', note: 'Unburned fuel can overheat and ruin it. That is expensive.' },
      { ok: false, name: 'Gas mileage', note: 'Worse.' },
    ],
    fixes: [
      { name: cyl ? `Swap coil ${cyl} with a neighbor` : 'Check all spark plugs', note: cyl ? 'If the misfire follows the coil to the other cylinder, replace that coil.' : 'Worn plugs cause misfires on several cylinders. Plugs are due around 105,000 miles (169,000 km).', tag: 'easy', spot: cyl ? { ...COIL[cyl], r: 16 } : { cx: 160, cy: 80, r: 40 }, where },
      { name: 'Spark plug', note: 'Pull it and look for wear, oil or cracks. The back-row plugs need the intake plenum off.', tag: 'moderate', spot: cyl ? { ...COIL[cyl], r: 16 } : { cx: 160, cy: 80, r: 40 }, where },
      { name: 'Fuel injector', note: 'A clogged or failed injector starves the cylinder.', tag: 'shop', spot: cyl ? { ...COIL[cyl], r: 16 } : { cx: 160, cy: 80, r: 40 }, where },
      { name: 'Compression test', note: 'Rules out a valve or ring problem.', tag: 'shop' },
    ],
  };
}

export const DETAILED = {
  P0456: {
    title: 'Small fuel vapor leak',
    sub: 'EVAP system · very small leak found',
    detail: "The ECM's EVAP leak test found a very small leak, about 0.5 mm (0.02 in). It runs the test after the car sits overnight.",
    level: 'yellow', safe: 'Safe to drive.', effects: EVAP_EFFECTS, fixes: EVAP_FIXES,
  },
  P0455: {
    title: 'Large fuel vapor leak',
    sub: 'EVAP system · large leak found',
    detail: 'The EVAP test found a big leak. Most often the gas cap is missing, loose or not clicked shut.',
    level: 'yellow', safe: 'Safe to drive.', effects: EVAP_EFFECTS, fixes: EVAP_FIXES,
  },
  P0442: {
    title: 'Small fuel vapor leak',
    sub: 'EVAP system · small leak found',
    detail: 'The EVAP test found a small leak, about 1 mm (0.04 in).',
    level: 'yellow', safe: 'Safe to drive.', effects: EVAP_EFFECTS, fixes: EVAP_FIXES,
  },
  P0171: {
    title: 'Running lean, bank 1',
    sub: 'Fuel mixture · too much air or too little fuel',
    detail: 'The ECM is adding a lot of extra fuel on bank 1 (cylinders 1, 3, 5) to keep the mixture right. Usually a vacuum leak or a dirty MAF sensor.',
    level: 'yellow', safe: 'Safe to drive. Get it checked within a few weeks.',
    effects: [
      { ok: false, name: 'Idle', note: 'May idle rough or hesitate.' },
      { ok: false, name: 'Gas mileage', note: 'Slightly worse.' },
      { ok: true, name: 'Engine damage', note: 'Unlikely if fixed in reasonable time.' },
    ],
    fixes: [
      { name: 'Vacuum leak (intake and PCV hoses)', note: 'Listen for a hiss at idle. Check the PCV hoses and intake boot for cracks.', tag: 'moderate', spot: { cx: 160, cy: 80, r: 36 }, where: 'On and around the top of the engine.' },
      { name: 'MAF sensor', note: 'Clean it with MAF cleaner spray. Replace if cleaning does not help.', tag: 'easy', spot: { cx: 118, cy: 76, r: 16 }, where: 'In the air intake tube, right after the air filter box (driver side).' },
      { name: 'Fuel pressure', note: 'A weak fuel pump or clogged filter makes both banks lean.', tag: 'shop' },
    ],
  },
  P0420: {
    title: 'Catalytic converter weak, bank 1',
    sub: 'Exhaust · catalyst below threshold',
    detail: 'The rear O2 sensor sees the converter is not cleaning the exhaust as well as it should.',
    level: 'yellow', safe: 'Safe to drive.',
    effects: [
      { ok: true, name: 'Driving', note: 'Usually no change.' },
      { ok: false, name: 'Exhaust', note: 'Possible rotten-egg smell.' },
    ],
    fixes: [
      { name: 'Exhaust leak before the rear O2 sensor', note: 'A leak can fool the sensor. Check flanges and gaskets.', tag: 'moderate', spot: { cx: 160, cy: 150, r: 24 }, where: 'Under the car, just behind the engine.' },
      { name: 'Rear O2 sensor (bank 1, sensor 2)', note: 'An old sensor can read wrong.', tag: 'moderate', spot: { cx: 176, cy: 150, r: 14 }, where: 'Under the car, after the converter on the back of the engine.' },
      { name: 'Catalytic converter', note: 'Replace only after the above are ruled out.', tag: 'shop' },
    ],
  },
  P0217: {
    title: 'Engine overheating',
    sub: 'Cooling · temperature too high',
    detail: 'Coolant got too hot. Driving like this can warp the heads or blow the head gasket.',
    level: 'red', safe: 'Pull over and turn the engine off. Do not open the radiator cap while hot.',
    effects: [{ ok: false, name: 'Engine', note: 'Serious damage if you keep driving.' }],
    fixes: [
      { name: 'Coolant level', note: 'Once cool, check the reservoir. Low coolant is the most common cause.', tag: 'easy', spot: { cx: 210, cy: 52, r: 16 }, where: 'Under the hood, front passenger side: the see-through reservoir.' },
      { name: 'Radiator fans', note: 'With the A/C on, both fans should run.', tag: 'easy', spot: { cx: 160, cy: 34, r: 24 }, where: 'Behind the grille, in front of the engine.' },
      { name: 'Thermostat or water pump', note: 'A stuck thermostat or failing pump stops coolant flow.', tag: 'shop' },
    ],
  },
  P0128: {
    title: 'Engine warms up too slowly',
    sub: 'Cooling · thermostat',
    detail: 'The engine took too long to reach normal temperature. Almost always a thermostat stuck open.',
    level: 'yellow', safe: 'Safe to drive. Heater may be weak and mileage a bit worse.',
    effects: [{ ok: false, name: 'Heater', note: 'Weaker heat, especially in winter.' }, { ok: false, name: 'Gas mileage', note: 'Slightly worse.' }],
    fixes: [{ name: 'Thermostat', note: 'Replace it with a new gasket.', tag: 'moderate', spot: { cx: 128, cy: 70, r: 16 }, where: 'Where the lower radiator hose meets the engine, driver side.' }],
  },
};
DETAILED.P0174 = { ...DETAILED.P0171, title: 'Running lean, bank 2', detail: 'The ECM is adding a lot of extra fuel on bank 2 (cylinders 2, 4, 6). If bank 1 is also lean, look for a shared cause like a vacuum leak or the MAF sensor.' };
DETAILED.P0430 = { ...DETAILED.P0420, title: 'Catalytic converter weak, bank 2' };
DETAILED.P0441 = { ...DETAILED.P0456, title: 'EVAP purge flow problem', sub: 'EVAP system · purge flow', detail: 'The ECM saw the wrong amount of vapor flowing to the engine. Often the purge valve.' };
DETAILED.P0300 = misfire(0);
for (let c = 1; c <= 6; c++) DETAILED['P030' + c] = misfire(c);

// Short meanings for other common codes.
const SHORT = {
  P0011: 'Intake cam timing too advanced, bank 1', P0021: 'Intake cam timing too advanced, bank 2',
  P0014: 'Exhaust cam timing too advanced, bank 1', P0024: 'Exhaust cam timing too advanced, bank 2',
  P0101: 'MAF sensor reading out of range', P0102: 'MAF sensor signal low', P0113: 'Intake air temp sensor high',
  P0116: 'Coolant temp sensor reading odd', P0117: 'Coolant temp sensor low', P0118: 'Coolant temp sensor high',
  P0122: 'Throttle position sensor low', P0130: 'Front O2 sensor, bank 1', P0133: 'Front O2 sensor slow, bank 1',
  P0135: 'Front O2 sensor heater, bank 1', P0137: 'Rear O2 sensor low, bank 1', P0138: 'Rear O2 sensor high, bank 1',
  P0141: 'Rear O2 sensor heater, bank 1', P0150: 'Front O2 sensor, bank 2', P0153: 'Front O2 sensor slow, bank 2',
  P0155: 'Front O2 sensor heater, bank 2', P0161: 'Rear O2 sensor heater, bank 2',
  P0172: 'Running rich, bank 1', P0175: 'Running rich, bank 2',
  P0325: 'Knock sensor circuit', P0335: 'Crankshaft position sensor', P0340: 'Camshaft position sensor, bank 1',
  P0345: 'Camshaft position sensor, bank 2', P0400: 'EGR flow', P0443: 'Purge valve circuit',
  P0447: 'EVAP vent valve circuit open', P0448: 'EVAP vent valve stuck closed', P0451: 'EVAP pressure sensor',
  P0452: 'EVAP pressure sensor low', P0453: 'EVAP pressure sensor high', P0460: 'Fuel level sensor',
  P0500: 'Vehicle speed sensor', P0505: 'Idle air control', P0506: 'Idle lower than expected',
  P0507: 'Idle higher than expected', P0603: 'ECM memory reset', P0605: 'ECM internal error',
  P0700: 'Transmission has its own code (CVT)', P0705: 'Transmission range sensor', P0715: 'CVT input speed sensor',
  P0720: 'CVT output speed sensor', P0744: 'Torque converter clutch', P0776: 'CVT pressure control solenoid B',
  P0840: 'CVT fluid pressure sensor', P0841: 'CVT fluid pressure sensor range', P0846: 'CVT fluid pressure sensor B',
  P0868: 'CVT line pressure low', P1777: 'CVT step motor (Nissan)', P1778: 'CVT step motor (Nissan)',
  P2096: 'Downstream fuel trim too lean, bank 1', P2097: 'Downstream fuel trim too rich, bank 1',
  P2098: 'Downstream fuel trim too lean, bank 2', P2099: 'Downstream fuel trim too rich, bank 2',
  P2135: 'Throttle position sensors disagree', P2138: 'Gas pedal position sensors disagree',
  P0A80: 'Hybrid battery', U0100: 'Lost communication with the ECM', U0101: 'Lost communication with the CVT',
  U1000: 'Module communication problem (Nissan)',
};
const RED = new Set(['P0335', 'P0605', 'P0868', 'P0217', 'P0118', 'U0100']);

function family(code) {
  const n = code.slice(1, 3);
  const sys = code[0];
  if (sys === 'U') return 'Communication between modules';
  if (sys === 'B') return 'Body (doors, seats, airbags)';
  if (sys === 'C') return 'Chassis (brakes, steering)';
  if (n === '01' || n === '02') return 'Fuel and air metering';
  if (n === '03') return 'Ignition or misfire';
  if (n === '04') return 'Emissions controls';
  if (n === '05') return 'Speed and idle control';
  if (n === '06') return 'Engine computer';
  if (n === '07' || n === '08' || n === '09') return 'Transmission (CVT)';
  return 'Engine';
}

export function describe(code) {
  const d = DETAILED[code];
  if (d) return { code, ...d, known: true };
  const short = SHORT[code];
  return {
    code,
    title: short || family(code),
    sub: family(code),
    detail: short ? 'Tap "What\'s wrong? Ask for help" for likely causes and what to check first.' : 'This code is not in the app\'s list yet. Tap "What\'s wrong? Ask for help" for an explanation.',
    level: RED.has(code) ? 'red' : 'yellow',
    safe: RED.has(code) ? 'Get this checked before driving far.' : 'Usually OK to drive. Get it checked soon.',
    effects: [],
    fixes: [],
    known: !!short,
  };
}

export const TAGS = {
  easy: { label: 'Easy · do it yourself', color: '#5EE07F' },
  moderate: { label: 'Moderate', color: '#FFD84D' },
  shop: { label: 'Shop', color: '#6CB4FF' },
};
