// At-home "Fix-it checklists": things you can check yourself in the driveway, no shop tools.
// Ordered from easiest and cheapest to hardest. Written for the 2017 Maxima (3.5L V6).
// Each step: what you need, how to do it, what "looks fine" and "found a problem" look like,
// and what to do about a problem. Progress is saved on the phone.
import { settings } from './store.js';

const SAFETY = 'Work with the engine off and cool unless a step says otherwise. No smoking or sparks near fuel parts.';

const EVAP = {
  id: 'evap',
  title: 'Fuel vapor (EVAP) leak',
  intro:
    'Your car seals the gas tank and pressure-tests it, usually after it has sat overnight. A small leak anywhere between the gas cap and the engine sets this code. These checks go from easiest to hardest. Most small EVAP leaks are found in the first five.',
  safety: SAFETY,
  confirm:
    'After any fix: clear the code, then drive normally for a few days, letting the car sit overnight. Open Engine light → Self-tests. When the "Fuel vapor (EVAP) leak test" says Finished and no code came back, it\'s fixed. The leak test score graph should climb back into the green.',
  steps: [
    {
      id: 'cap',
      tried: 'Gas cap',
      title: 'Gas cap and its rubber seal',
      level: 'Easy', time: '5 min', cost: '$0, or about $25 for a new Nissan cap',
      need: ['Flashlight', 'A clean rag'],
      how: [
        'Open the fuel door and take the cap off.',
        'Look at the rubber ring (O-ring) on the cap. It should be soft, round and smooth all the way around.',
        'Wipe the ring and the metal lip it seals against.',
        'Put it back and turn until it clicks at least 3 times.',
      ],
      pass: 'The ring is soft with no cracks or flat spots, and the cap clicks.',
      fail: 'The ring is cracked, flattened, dry or torn, or the cap doesn\'t click.',
      fix: 'Replace the cap with a Nissan one, not a cheap universal cap. Universal caps are a common cause of this exact code.',
    },
    {
      id: 'neck',
      title: 'Filler neck lip (where the cap seals)',
      level: 'Easy', time: '5 min', cost: '$0',
      need: ['Flashlight'],
      how: [
        'With the cap off, shine the light on the metal rim the cap seals against.',
        'Run a finger around the rim. Feel for nicks, dents, rust bumps or a rough edge.',
        'Check the rubber boot around the filler neck behind the fuel door for tears.',
      ],
      pass: 'The rim is smooth and shiny all the way around.',
      fail: 'Rust, pitting, a dent or a rough spot on the rim. Road salt causes this in Ontario.',
      fix: 'A rough rim means the cap can never seal. The filler neck needs replacing. That\'s a bigger job, so get a price first.',
    },
    {
      id: 'green',
      title: 'EVAP service port cap (small green cap)',
      level: 'Easy', time: '5 min', cost: 'About $5 if missing',
      need: ['Flashlight'],
      how: [
        'Open the hood. Look along the hoses on top and at the front of the engine for a small green plastic cap on a metal fitting. It looks like a tire valve cap.',
        'Make sure it\'s there, screwed on, and not cracked.',
      ],
      pass: 'The green cap is there and snug.',
      fail: 'It\'s missing, cracked or loose.',
      fix: 'Screw on a new EVAP service port cap from a parts store (a few dollars). A missing one is a classic cause of small-leak codes. If you can\'t find the port, that\'s okay. Not every car shows it easily. Mark it skipped.',
    },
    {
      id: 'purge-look',
      tried: 'Purge valve (canister purge solenoid)',
      title: 'Purge valve: look and listen',
      level: 'Easy', time: '10 min', cost: '$0',
      need: ['Flashlight'],
      how: [
        'Find the purge valve: a small plastic valve on or near the top of the engine with an electrical plug and two hoses. One hose goes to the intake, the other heads toward the back of the car.',
        'Check the plug is clicked in all the way and the hoses are pushed fully onto both ends.',
        'Look for cracks in the hoses right at the valve, where they bend.',
        'Start the engine and let it warm up for 10 minutes. Put your fingers on the valve. When it\'s working you\'ll feel a light ticking or clicking.',
      ],
      pass: 'Plug and hoses are tight, no cracks, and you feel it ticking once warm.',
      fail: 'A loose hose or plug, a cracked hose, or no ticking at all when warm.',
      fix: 'Push loose hoses back on and replace cracked ones. If it never ticks, the valve may be stuck. Do the next step to be sure.',
    },
    {
      id: 'purge-blow',
      title: 'Purge valve: does it hold air when off?',
      level: 'Medium', time: '15 min', cost: '$0, or about $20 for a hand vacuum pump',
      need: ['Pliers for hose clamps', 'A short piece of clean hose, or a hand vacuum pump', 'Rag for a few drops of fuel'],
      how: [
        'Engine OFF. Pull off the hose on the side of the purge valve that goes toward the back of the car (the canister side).',
        'Through a clean hose (never put your mouth on the fuel hose), gently blow into the valve\'s open port. Or pull a vacuum with a hand pump.',
        'Put the hose back on and make sure it\'s fully seated.',
      ],
      pass: 'No air goes through. The valve is closed when the engine is off, which is correct.',
      fail: 'Air passes straight through. The valve is stuck open. This is a very common Nissan failure, and it can also cause hard starts right after filling up.',
      fix: 'Replace the purge valve. It usually unplugs and unclips with two hoses. The part is often $30 to $80.',
    },
    {
      id: 'hoses',
      tried: 'EVAP hoses',
      title: 'EVAP hoses under the car',
      level: 'Medium', time: '20 min', cost: '$0',
      need: ['Flashlight', 'Safety glasses', 'Ramps or a safe jack and jack stands (never go under a car held only by a jack)'],
      how: [
        'Follow the hoses from the purge valve back along the underside of the car toward the gas tank.',
        'Look where rubber hose joins plastic or metal lines. Those joints crack first.',
        'Gently squeeze the rubber sections and wiggle each quick-connect fitting. They should feel firm and clicked in.',
        'Look for chewed spots (mice like these hoses), rust on metal lines, and hoses rubbing on the body.',
      ],
      pass: 'Hoses are firm, every connector is clicked in, and there are no cracks, chews or rust holes.',
      fail: 'A crack, a soft or swollen spot, a chewed hose, or a connector that pulls loose.',
      fix: 'Replace that section of hose or reconnect the fitting until it clicks. Fuel-rated hose only.',
    },
    {
      id: 'vent',
      tried: 'Canister vent valve',
      title: 'Charcoal canister and vent valve',
      level: 'Medium', time: '20 min', cost: '$0',
      need: ['Flashlight', 'Ramps or jack stands', 'Rag'],
      how: [
        'Under the back of the car near the gas tank, find the charcoal canister: a black plastic box with hoses. The vent valve is a small valve with an electrical plug on or near it.',
        'Check the plug is clicked in and the pins aren\'t green or corroded.',
        'Look at the vent hose and its little filter or opening. It should be clean, not packed with mud, dirt, spider webs or bugs.',
        'Look for cracks in the canister itself.',
      ],
      pass: 'Clean vent opening, plug tight and clean, canister not cracked.',
      fail: 'A dirty or blocked vent, a corroded plug, or a cracked canister. A blocked vent can also make it hard to fill the tank. The pump keeps clicking off.',
      fix: 'Clean out the vent opening and reseat the plug. If the plug is corroded or the canister is cracked, replace the vent valve or canister. Vent valves often cost $40 to $90.',
    },
    {
      id: 'fill',
      title: 'Fill-up habits',
      level: 'Easy', time: 'Next fill-up', cost: '$0',
      need: [],
      how: [
        'Stop pumping at the first click. Don\'t "top off" to round the price.',
        'Topping off pushes liquid gas into the charcoal canister, which can ruin it and the vent valve over time.',
      ],
      pass: 'You already stop at the first click.',
      fail: 'You or your dad usually top off after the click.',
      fix: 'Stop topping off. If you have, the canister may already be soaked. If the code keeps coming back after everything else checks out, the canister is the next suspect.',
    },
    {
      id: 'remote',
      title: 'Remote start pattern',
      level: 'Easy', time: '1 week', cost: '$0',
      need: [],
      how: [
        'For one week, start the car with the key or button instead of remote start.',
        'Keep using the app on each drive so it records the leak test.',
      ],
      pass: 'The code still comes back. Remote start isn\'t the trigger, it\'s just when the test runs.',
      fail: 'The code stays away without remote start, and comes back when you use it again.',
      fix: 'Remote start lets the engine idle right after a long cold sit, which is exactly when the car runs its leak test. So remote start usually isn\'t the cause, it just lets the test catch an existing leak. If the code ONLY shows with remote start, write that in "Tell me what\'s happening" so the help service can dig into it.',
    },
  ],
};

const MAF = {
  id: 'maf',
  title: 'Mass air flow (MAF) sensor',
  intro:
    'The MAF sensor measures the air going into the engine. Dirt on it, air leaking in past it, or a bad plug makes its reading not match what the engine expects. These checks go from easiest to hardest.',
  safety: SAFETY,
  confirm:
    'After a fix: clear the code and drive for a few days. Check Fuel and spark → fuel mixture. It should be back near normal. Under Your car\'s normal, "Air flow at idle" should sit inside its green band.',
  steps: [
    {
      id: 'box',
      title: 'Air filter box closed and sealed',
      level: 'Easy', time: '10 min', cost: '$0, or about $20 for a filter',
      need: ['Flashlight'],
      how: [
        'Open the hood. Find the black air filter box at the front of the engine bay.',
        'Undo the clips, lift the lid and look at the filter. Light gray is fine. Black or packed with leaves means replace it.',
        'Put the filter back seated flat in its groove, then close the lid and snap every clip.',
      ],
      pass: 'The filter is reasonably clean, sits flat, and every clip is snapped shut.',
      fail: 'A clip is broken or open, the lid doesn\'t sit flat, or the filter is filthy.',
      fix: 'Replace the filter and make sure the lid seals all the way around. Even a small gap lets in air the MAF doesn\'t see.',
    },
    {
      id: 'plug',
      title: 'MAF sensor plug',
      level: 'Easy', time: '5 min', cost: '$0',
      need: ['Flashlight'],
      how: [
        'Find the MAF sensor: a small plastic part with an electrical plug, on the tube right after the air filter box.',
        'Engine off. Press the tab and pull the plug off.',
        'Look at the pins for green or white crust, or bent pins.',
        'Push it back on until it clicks.',
      ],
      pass: 'Pins are clean and the plug clicks on firmly.',
      fail: 'Corrosion, a bent pin, or a plug that won\'t click.',
      fix: 'Spray the pins with electrical contact cleaner, let them dry, and reconnect. A broken latch can be held with a zip tie.',
    },
    {
      id: 'boot',
      title: 'Intake tube between the filter box and the engine',
      level: 'Easy', time: '10 min', cost: '$0',
      need: ['Flashlight', 'Screwdriver for clamps'],
      how: [
        'Follow the big rubber tube from the air box to the engine (the throttle body).',
        'Squeeze it all along, especially in the folds. Cracks hide in the folds.',
        'Check both hose clamps are tight.',
        'Check the small hoses that plug into this tube are on and not cracked.',
      ],
      pass: 'No cracks even when squeezed, and the clamps are tight.',
      fail: 'A split in a fold, a loose clamp, or a small hose popped off.',
      fix: 'Tighten the clamps and reconnect loose hoses. A cracked intake tube needs replacing. Air leaking in after the MAF is a top cause of MAF and lean codes.',
    },
    {
      id: 'clean',
      title: 'Clean the MAF sensor',
      level: 'Easy', time: '20 min', cost: 'About $12 for MAF cleaner spray',
      need: ['MAF sensor cleaner spray (not brake or carb cleaner)', 'Screwdriver or bit for the 2 small screws'],
      how: [
        'Engine off. Unplug the MAF sensor.',
        'Remove the 2 small screws and gently pull the sensor straight out of the tube.',
        'Spray the thin wires or tiny element generously with MAF cleaner, about 10 to 15 sprays. Never touch them.',
        'Let it air dry completely for at least 15 minutes.',
        'Put it back in the same way, screw it in, and plug it in until it clicks.',
      ],
      pass: 'Done, and the engine runs normally after.',
      fail: 'The element looks damaged or broken.',
      fix: 'If it\'s damaged, replace the MAF sensor with a Nissan or Hitachi one. Cheap no-name MAF sensors often cause this same code.',
    },
    {
      id: 'vac',
      title: 'Vacuum hoses and PCV hose',
      level: 'Medium', time: '15 min', cost: '$0',
      need: ['Flashlight'],
      how: [
        'Start the engine and let it idle.',
        'Listen around the top of the engine for a hiss or whistle.',
        'Look at small rubber hoses on the intake. Gently bend them and look for cracks. The PCV hose from the valve cover is a common one.',
      ],
      pass: 'No hissing, and the hoses are soft with no cracks.',
      fail: 'A hiss, or a cracked or brittle hose.',
      fix: 'Replace the cracked hose. Vacuum hose is cheap at any parts store.',
    },
    {
      id: 'appcheck',
      title: 'Check the numbers in the app',
      level: 'Easy', time: '10 min drive', cost: '$0',
      need: ['The adapter plugged in'],
      how: [
        'Open More → Live data with the engine warm and idling.',
        'Air flow (MAF) at warm idle should be about 2.5 to 4.5 g/s on this engine.',
        'Long-term fuel trims should be between −10% and +10%.',
      ],
      pass: 'Air flow and fuel trims are in those ranges.',
      fail: 'Air flow is much lower (dirty or failing sensor), or trims are above +10% (air leak or a sensor reading low).',
      fix: 'If everything above checked out and the numbers are still off, the MAF sensor is likely worn out. Replace it with a Nissan or Hitachi part.',
    },
  ],
};

const GROUPS = [
  [/^P04(4|5)/, EVAP],
  [/^P010[0-4]$/, MAF],
  [/^P017[14]$/, MAF],
];
export function checklistFor(code) {
  const g = GROUPS.find(([re]) => re.test(code));
  return g ? g[1] : null;
}

// Progress: { [code]: { [stepId]: { s: 'ok'|'bad'|'skip', at } } }
const key = () => (settings().practice ? 'carhealth-fix-practice' : 'carhealth-fix');
let mem = {};
const load = () => {
  try { return JSON.parse(localStorage.getItem(key()) || '{}'); } catch { return mem[key()] || {}; }
};
const save = (v) => {
  try { localStorage.setItem(key(), JSON.stringify(v)); } catch { mem[key()] = v; }
};
export const progressFor = (code) => load()[code] || {};
export function setStep(code, step, s) {
  const p = load();
  p[code] ||= {};
  if (s) p[code][step] = { s, at: Date.now() };
  else delete p[code][step];
  save(p);
}
export const resetChecklist = (code) => {
  const p = load();
  delete p[code];
  save(p);
};
