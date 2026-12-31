import { Http, type Query, type Settings } from "./http.ts";
import { List } from "./list.ts";
import { Listener, type ListenFilter } from "./listen.ts";
import { giveOrder, type OrderOptions, valueOf } from "./order.ts";
import type {
  About,
  Device,
  DeviceDetails,
  Highlight,
  Latest,
  ListenerInfo,
  Order,
  Page,
  Problem,
  Profile,
  Reading,
  Site,
} from "./types.ts";

export { HyphenError } from "./error.ts";
export type { Settings } from "./http.ts";
export type { List } from "./list.ts";
export type { AboutError, Handlers, Listener, ListenFilter } from "./listen.ts";
export type { OrderOptions } from "./order.ts";
export type * from "./types.ts";

type Limit = {
  /** How many you want at most. */
  limit?: number;
};
/** Which devices. Every one that is given has to fit. */
export type DeviceFilter = {
  /** The name or the id of a site. */
  site?: string;
  /** The name or the id of a device profile. */
  profile?: string;
  online?: boolean;
  /** A part of the name or of the identity. */
  text?: string;
};
export type LatestFilter = DeviceFilter & {
  /** The name or the id of a highlight. Then only devices that measure it are in the list. */
  highlight?: string;
};
export type ProblemFilter = Omit<DeviceFilter, "text" | "online"> & {
  /** The identity, the id or the name of a device. */
  device?: string;
  /** False also gives the ones that ended. */
  open?: boolean;
};
export type ReadingFilter = {
  /** From this moment on, by when Hyphen got it. */
  from?: Date | string;
  /** Up to this moment, without it. */
  to?: Date | string;
  /** Usually the newest come first. */
  order?: "newest" | "oldest";
};

/** One Command Center, and what this program may see of it. */
export class Hyphen {
  readonly #http: Http;

  constructor(settings: Settings) {
    this.#http = new Http(settings);
  }

  #list<T>(path: string[], { limit, ...query }: Query & Limit, most: number, endless?: string) {
    return new List<T>((part) => this.#http.get<Page<T>>(path, { ...query, ...part }), { limit, most, endless });
  }

  /** What this key may do. Good to ask once when a program starts, to know that the key works. */
  about(): Promise<About> {
    return this.#http.get([]);
  }

  readonly sites = {
    list: (): Promise<Site[]> => this.#http.get(["sites"]),
  };
  readonly profiles = {
    list: (): Promise<Profile[]> => this.#http.get(["profiles"]),
  };
  readonly highlights = {
    list: (): Promise<Highlight[]> => this.#http.get(["highlights"]),
  };
  readonly devices = {
    /** By name. */
    list: (filter: DeviceFilter & Limit = {}): List<Device> => this.#list(["devices"], filter, 500),
  };
  readonly problems = {
    /** The open ones, the newest first. */
    list: (filter: ProblemFilter & Limit = {}): List<Problem> => this.#list(["problems"], filter, 500),
  };

  /**
   * Tells your program what happens, from now on. Hyphen remembers under this
   * name how far it is, so after a break it goes on where it was. An event can
   * come twice then, but none is left out.
   */
  listen(name: string, filter: ListenFilter = {}): Listener {
    return new Listener(name, filter, this.#http);
  }
  /** The names that this key listens with. */
  readonly listeners = {
    list: (): Promise<ListenerInfo[]> => this.#http.get(["listeners"]),
    /** For one that you don't need any more. With the same name it starts from now on. */
    end: async (name: string): Promise<void> => void (await this.#http.delete(["listeners", name])),
  };

  /** What this app told devices to do. `hyphen.device(…).run(…)` gives one. */
  readonly orders = {
    /** How far it is, by its `id`. */
    get: (id: string): Promise<Order> => this.#http.get(["orders", id]),
    /** Takes back one that can still go out. One that is out stays as it is, so look at its `state`. */
    cancel: (id: string): Promise<Order> => this.#http.delete(["orders", id]),
  };

  /** What each device measured last. */
  latest(filter: LatestFilter & Limit = {}): List<Latest> {
    return this.#list(["latest"], filter, 200);
  }

  /** One device, by its identity, its id or its name. Nothing is asked before you want something of it. */
  device(device: string): OneDevice {
    return new OneDevice(device, this.#http, (...values) => this.#list(...values));
  }
}

type MakeList = <T>(path: string[], query: Query & Limit, most: number, endless?: string) => List<T>;

/** From `hyphen.device(…)`. */
export class OneDevice {
  readonly #device: string;
  readonly #http: Http;
  readonly #list: MakeList;

  constructor(device: string, http: Http, list: MakeList) {
    this.#device = device;
    this.#http = http;
    this.#list = list;
  }

  /** With its sensors, functions, variables and open problems. */
  get(): Promise<DeviceDetails> {
    return this.#http.get(["devices", this.#device]);
  }

  /** What it measured last. */
  async latest(): Promise<Latest> {
    const { items } = await this.#http.get<Page<Latest>>(["latest"], { device: this.#device });
    // Without such a device there is an error, so there is always one.
    return items[0]!;
  }

  /**
   * Runs one of its functions, for a key that may do that. It gives the order
   * with the answer of the device, and fails when the device refused it or
   * didn't answer. With `later` it can also still be `waiting`.
   */
  async run(name: string, value?: string | number, options?: OrderOptions): Promise<Order> {
    return giveOrder(this.#http, this.#device, { function: name, value: valueOf(value) }, options);
  }
  /** Asks the device for one of its variables, now. What it measures is in `latest()`, which is quicker. */
  async ask(variable: string, options?: OrderOptions): Promise<Order> {
    return giveOrder(this.#http, this.#device, { variable }, options);
  }

  /** What it sent. For a long time, go through it with `for await`. */
  readings(filter: ReadingFilter & Limit = {}): List<Reading> {
    const { from } = filter;
    return this.#list(
      ["devices", this.#device, "readings"],
      filter,
      500,
      from === undefined
        ? 'That would be all that this device ever sent. Say from when with "from", how many with "limit", or go through it with "for await"'
        : undefined,
    );
  }

  /** The open ones, the newest first. With `open: false` also the ones that ended. */
  problems(filter: Pick<ProblemFilter, "open"> & Limit = {}): List<Problem> {
    return this.#list(["problems"], { ...filter, device: this.#device }, 500);
  }
}
