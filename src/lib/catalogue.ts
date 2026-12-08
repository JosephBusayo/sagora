/**
 * What Sagora sells, and what each of those jobs physically needs.
 *
 * From the implement reference at the back of Karim's handover (23 November 2026), which lists
 * twenty services against the equipment each one takes. Two warnings in that document shape this
 * file more than anything else:
 *
 *   "These are service-specific alternatives, not a list every provider must own."
 *   "A catalogue match does not prove compatibility or activate a service."
 *
 * So this says what *kind* of thing a job needs — a plough of some sort, a tractor to pull it —
 * and nothing more. Whether a particular plough actually fits a particular tractor is a separate
 * question, recorded per pair by a person, in lib/pairing.ts. A type match here is a prerequisite
 * for that question, never an answer to it.
 *
 * No imports: the server reads it to decide what can be quoted, and the forms read it to decide
 * what to offer.
 */

/* ------------------------------------------------------------------- services */

export type Service = {
  id: string;
  label: string;
  /**
   * Whether this service is switched on for the current deployment. "Keep services outside the
   * approved deployment inactive" — the catalogue carries all twenty so the data model and the
   * equipment register can describe them, but only the approved ones are offered to farmers or
   * can be covered by a provider.
   */
  active: boolean;
  /**
   * Where this falls in the farming year. Lower happens first.
   *
   * It exists because a request can now ask for several operations at once and they are not
   * interchangeable: you cannot harrow a field you have not ploughed. The farmer ticks what they
   * want and this decides the order, so nobody has to drag rows into sequence and nobody can get
   * it wrong. The numbers are spaced so a service can be slotted between two without renumbering.
   */
  order: number;
};

/**
 * The three that are live are the three Sagora has always sold, with their original ids, so every
 * request, coverage pair and equipment row already in the database keeps its meaning. The rest are
 * listed and inactive, waiting on Karim.
 */
export const SERVICES: readonly Service[] = [
  // Live.
  { id: "ploughing", label: "Ploughing", active: true, order: 20 },
  { id: "harvesting", label: "Harvesting", active: true, order: 80 },
  { id: "planting", label: "Planting", active: true, order: 50 },

  // Land preparation.
  { id: "harrowing", label: "Harrowing", active: false, order: 30 },
  { id: "cultivation", label: "Cultivation or rotavating", active: false, order: 35 },
  { id: "deep_loosening", label: "Deep loosening", active: false, order: 10 },
  { id: "ridging", label: "Ridging", active: false, order: 45 },
  { id: "levelling", label: "Levelling", active: false, order: 40 },
  { id: "rice_puddling", label: "Rice puddling", active: false, order: 38 },

  // Planting and seeding.
  { id: "drilling", label: "Drilling or row planting", active: false, order: 52 },
  { id: "rice_direct_seeding", label: "Direct seeding of rice", active: false, order: 54 },
  { id: "rice_transplanting", label: "Rice transplanting", active: false, order: 56 },

  // Crop care.
  { id: "fertiliser_spreading", label: "Fertiliser spreading", active: false, order: 60 },
  { id: "spraying", label: "Spraying", active: false, order: 65 },
  { id: "slashing", label: "Slashing or mowing", active: false, order: 70 },

  // Harvest and after.
  { id: "combine_harvesting", label: "Rice combine harvesting", active: false, order: 82 },
  { id: "rice_cutting", label: "Rice cutting only", active: false, order: 84 },
  { id: "threshing", label: "Threshing or maize shelling", active: false, order: 90 },
  { id: "grain_cleaning", label: "Grain cleaning", active: false, order: 95 },
  { id: "baling", label: "Straw or hay baling", active: false, order: 97 },

  // Moving things about. The handover keeps these two apart on purpose.
  { id: "transport", label: "Farm transport", active: false, order: 100 },
  { id: "loading", label: "Loading", active: false, order: 102 },
  { id: "post_hole_digging", label: "Post hole digging", active: false, order: 110 },
];

/**
 * Only what is switched on, in the order the work happens: ploughing, then planting, then
 * harvesting.
 *
 * Joseph, 25 Nov 2026, asked for exactly that order on the farmer's form and "do not arrange
 * these options alphabetically". Sorting by `order` rather than writing a second list means the
 * tick-boxes come out in the same sequence a package is actually planned in (`inFieldOrder`), so
 * a farmer reading down the form sees the order their stages will run in.
 */
export const activeServices = (): readonly Service[] =>
  SERVICES.filter((s) => s.active).slice().sort((a, b) => a.order - b.order);

export const serviceLabelOf = (id: string) => SERVICES.find((s) => s.id === id)?.label ?? id;
export const isService = (id: string) => SERVICES.some((s) => s.id === id);
export const isActiveService = (id: string) => SERVICES.some((s) => s.id === id && s.active);

/** Where one service falls in the year. Unknown ids sort last rather than first. */
export const orderOf = (id: string) => SERVICES.find((s) => s.id === id)?.order ?? 999;

/**
 * The same services, in the order the work has to happen.
 *
 * Used wherever a farmer has chosen more than one: the request stores them in this order, the
 * provider plans them in this order, and the holds are placed in this order. Sorting here rather
 * than trusting the form means a request assembled by voice intake, by a coordinator or by the
 * API all come out the same way.
 */
export const inFieldOrder = (ids: readonly string[]): string[] =>
  [...new Set(ids)].sort((a, b) => orderOf(a) - orderOf(b) || a.localeCompare(b));

/* ---------------------------------------------------------------------- kinds */

/**
 * The kinds of thing that can be on a register. Grown from six to match the implement reference;
 * the original six keep their ids so nothing already registered changes meaning.
 */
export const KINDS = [
  // Machines: they have an engine and move themselves. `mounts` is empty — nothing hangs off a
  // machine except the implements that name it.
  { id: "tractor", label: "Tractor", power: true, mounts: [] },
  { id: "power_tiller", label: "Power tiller", power: true, mounts: [] },
  { id: "combine", label: "Combine harvester", power: true, mounts: [] },
  { id: "harvester", label: "Harvester", power: true, mounts: [] },

  // Land preparation.
  { id: "plough", label: "Plough", power: false, mounts: ["tractor", "power_tiller"] },
  { id: "harrow", label: "Harrow", power: false, mounts: ["tractor"] },
  { id: "cultivator", label: "Tine cultivator", power: false, mounts: ["tractor"] },
  { id: "rotavator", label: "Rotary tiller or rotavator", power: false, mounts: ["tractor", "power_tiller"] },
  { id: "subsoiler", label: "Subsoiler or ripper", power: false, mounts: ["tractor"] },
  { id: "ridger", label: "Ridger", power: false, mounts: ["tractor", "power_tiller"] },
  { id: "leveller", label: "Levelling board or blade", power: false, mounts: ["tractor"] },
  { id: "hydrotiller", label: "Floating hydrotiller", power: false, mounts: [] },
  // Wetland rice: the wheels that stop a machine sinking, and the blade that stirs the mud.
  { id: "puddler", label: "Puddler or cage wheels", power: false, mounts: ["tractor", "power_tiller"] },

  // Seeding and planting.
  { id: "seed_drill", label: "Seed drill", power: false, mounts: ["tractor", "power_tiller"] },
  { id: "planter", label: "Row planter", power: false, mounts: ["tractor"] },
  { id: "rice_seeder", label: "Rice seeder", power: false, mounts: [] },
  { id: "transplanter", label: "Rice transplanter", power: false, mounts: [] },

  // Crop care.
  { id: "spreader", label: "Fertiliser spreader", power: false, mounts: ["tractor"] },
  { id: "sprayer", label: "Boom sprayer", power: false, mounts: ["tractor"] },
  { id: "slasher", label: "Rotary slasher or cutter", power: false, mounts: ["tractor"] },
  { id: "weeder", label: "Inter-row weeder", power: false, mounts: ["tractor", "power_tiller"] },

  // Harvest and after.
  { id: "reaper", label: "Reaper", power: false, mounts: ["tractor", "power_tiller"] },
  { id: "thresher", label: "Thresher", power: false, mounts: ["tractor"] },
  { id: "sheller", label: "Maize sheller", power: false, mounts: ["tractor"] },
  { id: "grain_cleaner", label: "Grain cleaner", power: false, mounts: [] },
  { id: "baler", label: "Baler", power: false, mounts: ["tractor"] },

  // Moving things.
  { id: "trailer", label: "Trailer", power: false, mounts: ["tractor", "power_tiller"] },
  { id: "loader", label: "Loader and bucket", power: false, mounts: ["tractor"] },
  { id: "auger", label: "Post hole digger or auger", power: false, mounts: ["tractor"] },

  // The original catch-all, kept so existing rows still resolve.
  { id: "machine", label: "Machine", power: true, mounts: [] },
  { id: "other", label: "Other attachment", power: false, mounts: ["tractor", "power_tiller"] },
] as const;

export type Kind = (typeof KINDS)[number]["id"];
export const kindLabelOf = (id: string) => KINDS.find((k) => k.id === id)?.label ?? id;
export const isPowerUnit = (id: string) => KINDS.some((k) => k.id === id && k.power);
/** Whether this implement can be hitched to this machine at all. */
export const mountsOn = (implement: string, machine: string) =>
  (KINDS.find((k) => k.id === implement)?.mounts as readonly string[] | undefined)?.includes(machine) ?? false;

/* ------------------------------------------------------------------ what a job takes */

export type Kit = {
  /** Power units that can do this work. */
  power: readonly string[];
  /**
   * Implements needed, as groups of alternatives: one from each group. Ploughing takes a plough;
   * cultivation takes "a tine cultivator *or* a rotary tiller", which the handover is careful to
   * say "are not automatic substitutes" — so both satisfy the requirement, and which one is right
   * is the pairing review's business, not the catalogue's.
   */
  implements: readonly (readonly string[])[];
  /**
   * A unit that does the job on its own. "Do not require a separate tractor or thresher for a
   * self-contained unit" — a combine needs no tractor reserving alongside it, and a manually
   * pulled drum seeder is "independent equipment, not necessarily a tractor attachment".
   */
  selfContained?: readonly string[];
  /** The rule in the handover's own words, shown when a provider is short of something. */
  note?: string;
};

export const SERVICE_KIT: Record<string, Kit> = {
  ploughing: { power: ["tractor"], implements: [["plough"]], note: "A harrow alone does not qualify." },
  harrowing: { power: ["tractor"], implements: [["harrow"]], note: "Record whether it is mounted or trailed." },
  cultivation: {
    power: ["tractor"], implements: [["cultivator", "rotavator"]],
    note: "A tine cultivator and a rotary tiller are not automatic substitutes for one another.",
  },
  deep_loosening: { power: ["tractor"], implements: [["subsoiler"]], note: "Sized for the depth, soil and available power." },
  ridging: { power: ["tractor"], implements: [["ridger"]], note: "Confirm spacing and crop." },
  levelling: {
    power: ["tractor"], implements: [["leveller"]],
    note: "Laser levelling needs a compatible scraper and a complete control setup.",
  },
  rice_puddling: {
    power: ["tractor", "power_tiller"], implements: [["rotavator", "harrow", "hydrotiller"]],
    selfContained: ["hydrotiller"],
    note: "Wheel, rotary and harrow requirements depend on the model and the field.",
  },
  drilling: {
    power: ["tractor"], implements: [["seed_drill", "planter"]],
    note: "Confirm metering, rows and spacing.",
  },
  rice_direct_seeding: {
    power: [], implements: [["rice_seeder"]], selfContained: ["rice_seeder"],
    note: "A manually pulled drum seeder is independent equipment, not necessarily a tractor attachment.",
  },
  rice_transplanting: {
    power: ["tractor"], implements: [["transplanter"]], selfContained: ["transplanter"],
    note: "A self-propelled transplanter is a machine in its own right.",
  },
  fertiliser_spreading: {
    power: ["tractor"], implements: [["spreader"]],
    note: "This does not establish spraying capability.",
  },
  spraying: {
    power: ["tractor"], implements: [["sprayer"]],
    note: "A complete sprayer: tank, pump and nozzles.",
  },
  slashing: {
    power: ["tractor"], implements: [["slasher"]],
    note: "This does not imply stump removal or full land clearing.",
  },
  combine_harvesting: {
    power: ["combine"], implements: [], selfContained: ["combine"],
    note: "A rice-capable combine with a suitable header and threshing setup.",
  },
  rice_cutting: {
    power: ["tractor"], implements: [["reaper"]], selfContained: ["reaper"],
    note: "Cutting alone does not include threshing.",
  },
  threshing: {
    power: [], implements: [["thresher", "sheller"]], selfContained: ["thresher", "sheller"],
    note: "Record whether it is integrated, separately powered or tractor driven; reserve any separate power unit.",
  },
  grain_cleaning: {
    power: [], implements: [["grain_cleaner"]], selfContained: ["grain_cleaner"],
    note: "Grain cleaning is separate from threshing and from milling.",
  },
  baling: {
    power: ["tractor"], implements: [["baler"]],
    note: "Cutting and raking equipment is only needed when those operations are part of the agreed service.",
  },
  transport: { power: ["tractor"], implements: [["trailer"]], note: "Transport and loading are distinct services." },
  loading: { power: ["tractor"], implements: [["loader"]], note: "Transport and loading are distinct services." },
  post_hole_digging: { power: ["tractor"], implements: [["auger"]], note: "Sized for the task." },

  /* The two generic services Sagora has always sold. They are deliberately broad, because a
     farmer asking to have their rice harvested does not know whether that means a combine or a
     reaper — the provider decides that when they quote. */
  harvesting: {
    power: ["combine", "harvester", "tractor"], implements: [["reaper", "thresher"]],
    selfContained: ["combine", "harvester"],
    note: "A combine does it alone; a tractor needs a reaper.",
  },
  planting: {
    power: ["tractor"], implements: [["seed_drill", "planter", "rice_seeder", "transplanter"]],
    selfContained: ["rice_seeder", "transplanter"],
    note: "A drill, a row planter, a rice seeder or a transplanter, depending on the crop.",
  },
};

export const kitFor = (service: string): Kit => SERVICE_KIT[service] ?? { power: ["tractor"], implements: [] };

/** Whether this machine, on its own, can do the work without anything hitched to it. */
export function isSelfContainedFor(service: string, kind: string): boolean {
  return (kitFor(service).selfContained ?? []).includes(kind);
}

/** Whether this machine can be the power unit for the work. */
export function canPower(service: string, kind: string): boolean {
  const kit = kitFor(service);
  return kit.power.includes(kind) || isSelfContainedFor(service, kind);
}

/** The implement kinds that would satisfy this service, flattened, for offering a choice. */
export const implementKindsFor = (service: string): string[] => kitFor(service).implements.flat();

/**
 * Whether a kind of machine can take any part at all in the services Sagora sells today.
 *
 * The register carries all thirty-one kinds because the catalogue describes twenty services, but
 * only three of those services are switched on — so a provider can register a baler, or the
 * original catch-all "Machine", and then be refused at every quote with no idea why. Naming the
 * distinction lets the forms say it at the point the choice is made, rather than letting the
 * provider find out when a farmer is waiting.
 */
export function kindServesActiveService(kind: string): boolean {
  return activeServices().some((s) =>
    canPower(s.id, kind) || implementKindsFor(s.id).includes(kind));
}

/** The live services this kind of machine can take part in, in words, for an explanation. */
export function servicesForKind(kind: string): string[] {
  return activeServices()
    .filter((s) => canPower(s.id, kind) || implementKindsFor(s.id).includes(kind))
    .map((s) => s.label);
}

/**
 * What a service needs, in a sentence: "a tractor and a plough", "a combine, or a tractor with a
 * reaper or a thresher". Written out rather than listed so a refusal reads like an answer.
 */
export function kitSentence(service: string): string {
  const kit = kitFor(service);
  const alone = (kit.selfContained ?? []).map(kindLabelOf).map((l) => l.toLowerCase());
  const power = kit.power.filter((p) => !(kit.selfContained ?? []).includes(p)).map(kindLabelOf).map((l) => l.toLowerCase());
  const groups = kit.implements.map((g) => g.map(kindLabelOf).map((l) => l.toLowerCase()).join(" or "));
  const withPower = power.length && groups.length
    ? `${article(power.join(" or "))} with ${article(groups.join(" and "))}`
    : power.length ? article(power.join(" or "))
    : groups.length ? article(groups.join(" and "))
    : "a suitable machine";
  return alone.length ? `${article(alone.join(" or "))}, or ${withPower}` : withPower;
}

/** "plough" becomes "a plough"; "auger" becomes "an auger". Only ever used on kind labels. */
export const article = (noun: string) => `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;

/* --------------------------------------------------- the sizes a machine comes in */

/**
 * The variants of each kind: the sizes and models Sagora actually deals in.
 *
 * Karim's list of 28 November 2026. A 3-disc plough is a plough, so the kind is unchanged and
 * the size sits beside it — which keeps every pairing, service rule and registered machine
 * working, and still puts the detail in front of the farmer comparing two quotes and the
 * reviewer deciding whether to approve one.
 *
 * A kind with no entry here simply has no variants to choose from, and the form does not ask.
 */
export const VARIANTS: Record<string, readonly string[]> = {
  // Machines. A tractor is told apart by its drive, a harvester by what it does in one pass, a
  // transplanter by whether it is walked behind or ridden and how many rows it sets.
  tractor: ["Two-wheel drive (2WD)", "Four-wheel drive (4WD)", "Crawler (tracked)"],
  power_tiller: ["Under 10 hp", "10 to 14 hp", "15 hp and above"],
  combine: ["Tracked rice combine harvester", "Wheeled combine harvester", "Mini combine harvester", "FM World combine harvester"],
  reaper: ["Vertical conveyor reaper", "Reaper-binder", "Tractor-mounted reaper"],
  transplanter: ["Walk-behind, 4 rows", "Walk-behind, 6 rows", "Riding, 6 rows", "Riding, 8 rows", "Hand-pushed (no engine)"],
  rice_seeder: ["Drum seeder, hand pulled", "Powered seeder"],
  harvester: ["Type not listed"],
  thresher: ["Axial-flow thresher", "Drum thresher", "Multi-crop thresher", "Pedal (treadle) thresher"],
  sheller: ["Engine driven", "Hand cranked"],
  grain_cleaner: ["Winnower", "Destoner"],

  // Implements. Karim's sizes of 28 November 2026 are kept word for word, so no machine already
  // registered loses the size it was entered with.
  plough: ["2-disc plough", "3-disc plough", "4-disc plough", "Mouldboard plough"],
  harrow: ["14-disc harrow", "16-disc harrow", "Tine or spring harrow"],
  trailer: ["3 tons", "5 tons", "8–10 tons", "15 tons"],
  // Karim lists the blade twice, by where it hangs. Both are the levelling blade the catalogue
  // already knows; which end it goes on is the thing worth recording.
  leveller: ["Front blade", "Multipurpose rear blade", "Land plane or laser leveller"],
};

/* ------------------------------------------------------- machines, and their types */

/**
 * What a provider is asked first: which machine this is.
 *
 * Karim, 29 Nov 2026: "tractors, harvesters are like the machines, so every other thing is an
 * equipment", and choosing a harvester is what should bring up the types of harvester. The
 * register already knew the difference — `power` has always said which kinds have an engine —
 * but the form offered all thirty-one in one list, so a plough sat beside a combine as though
 * they were the same sort of thing to own.
 *
 * A family is a question, not a stored value. What is stored is still the `kind`, so every
 * service rule, pairing and registered machine keeps the meaning it had. A harvester's types
 * resolve to the kinds `combine` and `reaper`, which is what decides whether it can do a job on
 * its own — a combine cuts, threshes and cleans in one pass, a reaper only cuts.
 *
 * Classification follows the agricultural-engineering convention: machines are separated by
 * what carries them (self-propelled, walked behind, tractor-mounted) and what they do in one
 * pass. Sierra Leone's own fleet decided what is worth listing — the ministry's handovers are
 * tractors, power tillers, reapers, rice threshers, destoners and rice mills, and the rice
 * combines in the country are tracked machines.
 */
export const MACHINE_FAMILIES = [
  { id: "tractor", label: "Tractor", kinds: ["tractor"] },
  { id: "power_tiller", label: "Power tiller (walking tractor)", kinds: ["power_tiller"] },
  { id: "harvester", label: "Harvester", kinds: ["combine", "reaper", "harvester"] },
  { id: "transplanter", label: "Rice transplanter", kinds: ["transplanter"] },
  { id: "seeder", label: "Rice seeder", kinds: ["rice_seeder"] },
  { id: "thresher", label: "Thresher or sheller", kinds: ["thresher", "sheller"] },
  { id: "grain_cleaner", label: "Grain cleaner or destoner", kinds: ["grain_cleaner"] },
  { id: "hydrotiller", label: "Floating hydrotiller", kinds: ["hydrotiller"] },
  { id: "implement", label: "Implement or attachment (no engine of its own)", kinds: [] },
  // The two catch-alls the register has always had. Kept reachable so a machine registered
  // before this list existed can still be opened and edited.
  { id: "other", label: "Something else", kinds: ["machine", "other"] },
] as const;

export type MachineFamily = (typeof MACHINE_FAMILIES)[number]["id"];

/**
 * Everything with no engine that goes on the back of something: the implement family's types.
 *
 * Minus anything a machine family already claims. A reaper and a thresher are both — a reaper
 * can be walked behind or hung off a tractor, a thresher can have its own engine or be driven
 * off a power take-off — and which one it is, is its *type*. Listing them in two places would
 * be two ways to register the same machine.
 */
const CLAIMED = new Set(MACHINE_FAMILIES.flatMap((f) => f.kinds as readonly string[]));
const IMPLEMENT_KINDS = KINDS
  .filter((k) => !k.power && k.mounts.length > 0 && !CLAIMED.has(k.id))
  .map((k) => k.id as string);

export const kindsInFamily = (family: string): readonly string[] =>
  family === "implement" ? IMPLEMENT_KINDS
    : MACHINE_FAMILIES.find((f) => f.id === family)?.kinds ?? [];

/** Which family a kind belongs to, so editing a machine opens on the right one. */
export function familyOf(kind: string): string {
  const named = MACHINE_FAMILIES.find((f) => (f.kinds as readonly string[]).includes(kind));
  if (named) return named.id;
  return IMPLEMENT_KINDS.includes(kind) ? "implement" : "";
}

export type MachineType = { kind: string; variant: string; label: string };

/**
 * The second question: which type of that machine.
 *
 * One option per kind-and-size pair the family covers, so "Combine harvester" and "Reaper-binder"
 * are two answers to one question rather than two separate things to own. A kind with no sizes
 * contributes one option under its own name.
 */
export function typesFor(family: string): MachineType[] {
  return kindsInFamily(family).flatMap((kind) => {
    const sizes = variantsFor(kind);
    if (!sizes.length) return [{ kind, variant: "", label: kindLabelOf(kind) }];
    // A size that already says what it is on is left alone — "3-disc plough" needs no help. One
    // that does not is given the kind's name, or a trailer would be offered as "3 tons".
    const name = kindLabelOf(kind);
    const says = (variant: string) => variant.toLowerCase().includes(name.toLowerCase().split(" or ")[0]);
    return sizes.map((variant) => ({
      kind, variant, label: says(variant) ? variant : `${name} — ${variant}`,
    }));
  });
}

export const variantsFor = (kind: string): readonly string[] => VARIANTS[kind] ?? [];

/**
 * The implements a power unit can be fitted with, offered when one is registered.
 *
 * Drawn from the catalogue rather than written out again: anything that is not a power unit and
 * that some service names as an implement can go on the back of a tractor. A combine or a
 * harvester takes nothing — it is the whole machine — so it is offered nothing.
 *
 * What a provider ticks here is a claim about their own machine, not an engineering approval.
 * Whether one particular plough fits one particular tractor is `asset_pairing`, judged by a
 * person, per service. This does not stand in for that and is never read in its place.
 */
export function attachmentKindsFor(kind: string): string[] {
  return attachmentGroupsFor(kind).flatMap((g) => g.kinds);
}

/**
 * The same list, in two groups, because twenty-three tick-boxes in one block is not a choice.
 *
 * The first group is the implements the three live services actually use; the second is
 * everything else the catalogue knows, which a provider may still own and which Karim's list
 * names — a ridger, a rotavator, a trailer. Ticking one of those says what the machine can take,
 * not that Sagora sells the work yet.
 */
export function attachmentGroupsFor(kind: string): { label: string; kinds: string[] }[] {
  if (!isPowerUnit(kind)) return [];
  // Which implements fit is a question about the machine, not about Sagora's price list. A
  // tractor takes a disc harrow and a boom sprayer; a power tiller takes neither, and takes cage
  // wheels and an inter-row weeder, which no tractor list would have offered. A combine takes
  // nothing at all: it is the whole machine.
  const fits = KINDS.filter((k) => mountsOn(k.id, kind));
  if (!fits.length) return [];

  const live = new Set(activeServices().flatMap((s) => implementKindsFor(s.id)));
  return [
    { label: "For the work Sagora sells today", kinds: fits.filter((k) => live.has(k.id)).map((k) => k.id) },
    { label: "Other implements", kinds: fits.filter((k) => !live.has(k.id)).map((k) => k.id) },
  ].filter((g) => g.kinds.length > 0);
}

/* ------------------------------------------------------- machines and equipment */

/**
 * Machines and equipment as two lists (design note, approved by Joseph on 8 Dec 2026).
 *
 * The split is read from the kind, not stored: an item is **equipment** when it belongs to the
 * implement family (no engine of its own, goes on the back of something), and a **machine**
 * otherwise. The catch-alls ("Machine", "Other attachment") stay with the machines, so nothing
 * already registered moves out of sight. No migration: a second column would be a second copy
 * of a fact the catalogue already holds.
 */
export type AssetCategory = "machine" | "equipment";
export const categoryOf = (kind: string): AssetCategory => (familyOf(kind) === "implement" ? "equipment" : "machine");

/** The machine families the Add machine form offers: everything but the implements. */
export const MACHINE_ONLY_FAMILIES = MACHINE_FAMILIES.filter((f) => f.id !== "implement");

/**
 * The implement list, grouped the way it reads to a farmer: what the work is for.
 * Built from the implement family, so a kind added to the catalogue lands in a group rather than
 * nowhere — anything unplaced falls into the last group.
 */
const EQUIPMENT_GROUP_KINDS: { label: string; kinds: readonly string[] }[] = [
  { label: "Soil", kinds: ["plough", "harrow", "cultivator", "rotavator", "subsoiler", "ridger", "leveller", "puddler"] },
  { label: "Planting", kinds: ["seed_drill", "planter"] },
  { label: "Crop care", kinds: ["spreader", "sprayer", "weeder", "slasher"] },
  { label: "Harvest and after", kinds: ["baler"] },
  { label: "Moving things", kinds: ["trailer", "loader", "auger"] },
];

export function equipmentGroups(): { label: string; types: MachineType[] }[] {
  const all = typesFor("implement");
  const placed = new Set(EQUIPMENT_GROUP_KINDS.flatMap((g) => g.kinds));
  const groups = EQUIPMENT_GROUP_KINDS.map((g) => ({ label: g.label, types: all.filter((t) => g.kinds.includes(t.kind)) }));
  const rest = all.filter((t) => !placed.has(t.kind));
  if (rest.length) groups[groups.length - 1].types.push(...rest);
  return groups.filter((g) => g.types.length > 0);
}
