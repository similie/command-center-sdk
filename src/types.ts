/** What Hyphen answers. Every moment is a text such as "2026-01-31T12:00:00.000Z". */

export type About = {
  /** What Command Center knows this program as, and what it may do. */
  app: {
    id: string;
    name: string;
    may: "read" | "run";
    /** The ids of the sites that it may see. Null is the whole fleet. */
    sites: string[] | null;
  };
  hyphen: { version: string };
  now: string;
};

export type Site = {
  id: string;
  name: string;
  /** Such as "Asia/Kathmandu". */
  timezone: string;
  notes: string | null;
  /** How many devices it has, and how many of them are online. */
  devices: number;
  online: number;
};

/** A kind of device. */
export type Profile = { id: string; name: string; devices: number };

/** A value that people gave a name and a unit in Command Center, such as "Soil moisture" in "%". */
export type Highlight = {
  id: string;
  name: string;
  unit: string;
  /** How many decimals people see. The values here have all of them. */
  decimals: number;
};

export type Device = {
  id: string;
  /** What the device itself is called in its messages. It never changes. */
  identity: string;
  name: string;
  notes: string | null;
  site: { id: string; name: string; timezone: string } | null;
  profile: { id: string; name: string } | null;
  online: boolean;
  /** When it was last heard. */
  heardAt: string | null;
  lat: number | null;
  lng: number | null;
};

/** What a function takes, as somebody described it in Command Center. */
export type FunctionInput = {
  kind?: string;
  min?: number;
  max?: number;
  /** Whole numbers only. */
  whole?: boolean;
  unit?: string;
  choices?: { value: string; label: string }[];
  /** An example or a format. */
  hint?: string;
  /** Such as a password. */
  secret?: boolean;
};

export type DeviceFunction = {
  name: string;
  description: string | null;
  /** Null when nobody described the function. */
  input: FunctionInput | null;
  /** What people are asked before they run it. */
  warning: string | null;
  /** False when only people may run it. */
  forApps: boolean;
};

export type DeviceDetails = Device & {
  sensors: { key: string; name: string | null; nickname: string | null }[];
  functions: DeviceFunction[];
  variables: { name: string; description: string | null; unit: string | null }[];
  /** The open ones. */
  problems: Problem[];
};

/** A device in short. `site` is the id of its site. */
export type DeviceInShort = { id: string; identity: string; name: string; site: string | null };

export type Value = {
  /** The id of the highlight. */
  highlight: string;
  /** Such as "Soil moisture", or "Soil moisture, 40 cm deep" when a device has several. */
  name: string;
  unit: string;
  /** Null when the sensor gave no reading. */
  value: number | null;
};

export type Reading = {
  id: string;
  device: DeviceInShort;
  /** When the device measured. Null when it didn't say so, or when its clock wasn't set. */
  measuredAt: string | null;
  /** When Hyphen got it. */
  receivedAt: string;
  /** It couldn't be sent when it was measured, and came later. */
  late: boolean;
  /** Somebody works on the device, so better don't act on it. */
  maintenance: boolean;
  topic: string;
  /** The highlights in it. */
  values: Value[];
  /** All that the device sent. A text when it wasn't JSON. */
  content: unknown;
};

export type LatestValue = Value & Pick<Reading, "measuredAt" | "receivedAt" | "late" | "maintenance">;

export type Latest = {
  device: Device;
  /** The newest of each highlight, also when they came in different messages. */
  values: LatestValue[];
  /** The newest reading, whole. */
  reading: Reading | null;
};

/** What stops a device from doing its job. Newer versions of Hyphen can know more kinds. */
export type ProblemKind = "offline" | "battery" | "no_reading" | "signal" | "rolled_back" | (string & {});

export type Problem = {
  id: string;
  device: DeviceInShort;
  kind: ProblemKind;
  startedAt: string;
  /** Null while it is open. */
  endedAt: string | null;
  /** What was measured, and the limit. It depends on the kind. */
  detail: Record<string, unknown>;
};

/** One part of a list. `next` is the cursor of the part after it, or null at the end. */
export type Page<T> = { items: T[]; next: string | null };
