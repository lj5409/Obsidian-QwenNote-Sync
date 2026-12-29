import { stringify } from "yaml";
import type {
  CachedMetadata,
  DataAdapter,
  EventRef,
  PluginManifest,
  RequestUrlParam,
  RequestUrlResponse,
} from "obsidian";

export function normalizePath(path: string): string {
  const normalized = path
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
  return normalized || "/";
}

export function stringifyYaml(obj: unknown): string {
  return stringify(obj, { lineWidth: 0 });
}

let mockLanguage = "en";
let mockMomentLocale = "en";

export function getLanguage(): string {
  return mockLanguage;
}

export const moment = {
  locale(): string {
    return mockMomentLocale;
  },
};

export function __setMockLanguage(lang: string): void {
  mockLanguage = lang;
}

export function __setMockMomentLocale(loc: string): void {
  mockMomentLocale = loc;
}

export function __resetMockLanguage(): void {
  mockLanguage = "en";
  mockMomentLocale = "en";
}

/**
 * Mutable Platform mock. Defaults to the desktop app; mobile tests flip the
 * flags via __setMockPlatform and restore them with __resetMockPlatform.
 */
const DESKTOP_PLATFORM = {
  isDesktop: true,
  isMobile: false,
  isDesktopApp: true,
  isMobileApp: false,
  isIosApp: false,
  isAndroidApp: false,
  isPhone: false,
  isTablet: false,
  isMacOS: false,
  isWin: true,
  isLinux: false,
  isSafari: false,
};

export const Platform: Record<keyof typeof DESKTOP_PLATFORM, boolean> = {
  ...DESKTOP_PLATFORM,
};

export function __setMockPlatform(
  overrides: Partial<Record<keyof typeof DESKTOP_PLATFORM, boolean>>,
): void {
  Object.assign(Platform, overrides);
}

export function __setMockAndroidPlatform(): void {
  Object.assign(Platform, {
    isDesktop: false,
    isMobile: true,
    isDesktopApp: false,
    isMobileApp: true,
    isAndroidApp: true,
    isPhone: true,
    isWin: false,
  });
}

export function __resetMockPlatform(): void {
  Object.assign(Platform, DESKTOP_PLATFORM);
}

type RequestUrlHandler = (
  param: RequestUrlParam,
) => Promise<RequestUrlResponse>;

let mockRequestUrlHandler: RequestUrlHandler = () => {
  return Promise.reject(new Error("requestUrl mock handler not configured"));
};

export function __setMockRequestUrlHandler(handler: RequestUrlHandler): void {
  mockRequestUrlHandler = handler;
}

export async function requestUrl(
  param: RequestUrlParam | string,
): Promise<RequestUrlResponse> {
  const normalizedParam: RequestUrlParam =
    typeof param === "string" ? { url: param } : param;
  return mockRequestUrlHandler(normalizedParam);
}

export class Notice {
  public readonly message: string;
  public readonly timeout: number | undefined;
  public static instances: Notice[] = [];

  constructor(message: string, timeout?: number) {
    this.message = message;
    this.timeout = timeout;
    Notice.instances.push(this);
  }
}

export class TAbstractFile {
  public path: string;
  public name: string;

  constructor(path: string) {
    this.path = path === "/" ? "" : path;
    const parts = this.path.split("/");
    this.name = parts[parts.length - 1] ?? "";
  }
}

export class TFile extends TAbstractFile {
  public readonly extension: string;
  public readonly basename: string;

  constructor(path: string) {
    super(path);
    const dotIdx = this.name.lastIndexOf(".");
    this.extension = dotIdx >= 0 ? this.name.slice(dotIdx + 1) : "";
    this.basename = dotIdx >= 0 ? this.name.slice(0, dotIdx) : this.name;
  }
}

export class TFolder extends TAbstractFile {
  public children: TAbstractFile[] = [];

  constructor(path: string) {
    super(path);
  }
}

export class Events {
  private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  on(name: string, callback: (...args: unknown[]) => void): EventRef {
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
    }
    set.add(callback);
    return { name, callback };
  }

  offref(ref: EventRef): void {
    const typed = ref as unknown as {
      name: string;
      callback: (...args: unknown[]) => void;
    };
    this.listeners.get(typed.name)?.delete(typed.callback);
  }

  trigger(name: string, ...args: unknown[]): void {
    const set = this.listeners.get(name);
    if (!set) return;
    for (const cb of set) {
      cb(...args);
    }
  }
}

export class SecretStorage extends Events {
  private readonly store = new Map<string, string>();
  public throwOnAccess: Error | null = null;

  setSecret(id: string, secret: string): void {
    if (this.throwOnAccess) throw this.throwOnAccess;
    if (!/^[a-z0-9-]+$/.test(id)) {
      throw new Error(`Invalid secret ID: ${id}`);
    }
    this.store.set(id, secret);
  }

  getSecret(id: string): string | null {
    if (this.throwOnAccess) throw this.throwOnAccess;
    return this.store.has(id) ? (this.store.get(id) ?? null) : null;
  }

  listSecrets(): string[] {
    if (this.throwOnAccess) throw this.throwOnAccess;
    return Array.from(this.store.keys());
  }
}

export class FileSystemAdapter {
  private readonly basePath: string;
  private readonly files = new Map<string, string>();

  constructor(basePath = "C:\\Users\\Test\\Vault") {
    this.basePath = basePath;
  }

  getName(): string {
    return "mock-fs";
  }

  getBasePath(): string {
    return this.basePath;
  }

  exists(normalizedPath: string): Promise<boolean> {
    return Promise.resolve(this.files.has(normalizePath(normalizedPath)));
  }

  read(normalizedPath: string): Promise<string> {
    const key = normalizePath(normalizedPath);
    const val = this.files.get(key);
    if (val === undefined) {
      return Promise.reject(new Error(`ENOENT: ${key}`));
    }
    return Promise.resolve(val);
  }

  write(normalizedPath: string, data: string): Promise<void> {
    this.files.set(normalizePath(normalizedPath), data);
    return Promise.resolve();
  }

  mkdir(_normalizedPath: string): Promise<void> {
    return Promise.resolve();
  }

  __setRawFile(path: string, content: string): void {
    this.files.set(normalizePath(path), content);
  }

  __getRawFile(path: string): string | undefined {
    return this.files.get(normalizePath(path));
  }

  __listRawFiles(): string[] {
    return Array.from(this.files.keys());
  }
}

export class MockVault {
  public readonly adapter: FileSystemAdapter & Partial<DataAdapter>;
  public configDir = ".obsidian";
  private readonly root = new TFolder("");
  private readonly folders = new Map<string, TFolder>([["", this.root]]);
  private readonly files = new Map<string, TFile>();
  private readonly contents = new Map<string, string>();

  constructor(basePath = "C:\\Users\\Test\\Vault") {
    this.adapter = new FileSystemAdapter(basePath);
  }

  getRoot(): TFolder {
    return this.root;
  }

  getAbstractFileByPath(path: string): TAbstractFile | null {
    const norm = path === "" || path === "/" ? "" : normalizePath(path);
    if (norm === "") return this.root;
    return this.files.get(norm) ?? this.folders.get(norm) ?? null;
  }

  createFolder(path: string): Promise<TFolder> {
    const norm = normalizePath(path);
    if (norm === "/" || norm === "") {
      return Promise.resolve(this.root);
    }
    if (this.folders.has(norm) || this.files.has(norm)) {
      return Promise.reject(new Error("Folder already exists."));
    }
    const parentPath = norm.includes("/")
      ? norm.slice(0, norm.lastIndexOf("/"))
      : "";
    const parent = this.folders.get(parentPath);
    if (!parent) {
      return Promise.reject(new Error(`Parent folder does not exist: ${parentPath}`));
    }
    const folder = new TFolder(norm);
    this.folders.set(norm, folder);
    parent.children.push(folder);
    return Promise.resolve(folder);
  }

  create(path: string, data: string): Promise<TFile> {
    const norm = normalizePath(path);
    if (this.files.has(norm) || this.folders.has(norm)) {
      return Promise.reject(new Error("File already exists."));
    }
    const parentPath = norm.includes("/")
      ? norm.slice(0, norm.lastIndexOf("/"))
      : "";
    const parent = this.folders.get(parentPath);
    if (!parent) {
      return Promise.reject(new Error(`Parent folder does not exist: ${parentPath}`));
    }
    const file = new TFile(norm);
    this.files.set(norm, file);
    this.contents.set(norm, data);
    parent.children.push(file);
    return Promise.resolve(file);
  }

  __getContent(path: string): string | undefined {
    return this.contents.get(normalizePath(path));
  }

  __deleteFile(path: string): void {
    const norm = normalizePath(path);
    const file = this.files.get(norm);
    if (!file) return;
    this.files.delete(norm);
    this.contents.delete(norm);
    const parentPath = norm.includes("/")
      ? norm.slice(0, norm.lastIndexOf("/"))
      : "";
    const parent = this.folders.get(parentPath);
    if (parent) {
      parent.children = parent.children.filter((c) => c !== file);
    }
  }
}

export class MockMetadataCache extends Events {
  private readonly cache = new Map<string, CachedMetadata>();

  getFileCache(file: TFile): CachedMetadata | null {
    return this.cache.get(file.path) ?? null;
  }

  __setFileCache(path: string, metadata: CachedMetadata): void {
    this.cache.set(normalizePath(path), metadata);
  }
}

export class MockApp {
  public readonly vault: MockVault;
  public readonly metadataCache: MockMetadataCache;
  public readonly secretStorage: SecretStorage;
  public readonly appId: string;
  public readonly workspace = {
    layoutReadyCallbacks: [] as Array<() => void>,
    onLayoutReady(cb: () => void): void {
      this.layoutReadyCallbacks.push(cb);
    },
  };
  private readonly localStorageMap = new Map<string, unknown>();

  constructor(options?: { basePath?: string; appId?: string }) {
    this.vault = new MockVault(options?.basePath);
    this.metadataCache = new MockMetadataCache();
    this.secretStorage = new SecretStorage();
    this.appId = options?.appId ?? "test-vault-id-123";
  }

  loadLocalStorage(key: string): unknown {
    return this.localStorageMap.has(key)
      ? (this.localStorageMap.get(key) ?? null)
      : null;
  }

  saveLocalStorage(key: string, data: unknown): void {
    if (data === null || data === undefined) {
      this.localStorageMap.delete(key);
    } else {
      this.localStorageMap.set(key, data);
    }
  }
}

export class Plugin {
  public app: MockApp;
  public manifest: PluginManifest;
  private savedData: unknown = null;

  constructor(app: MockApp, manifest: PluginManifest) {
    this.app = app;
    this.manifest = manifest;
  }

  loadData(): Promise<unknown> {
    return Promise.resolve(this.savedData);
  }

  saveData(data: unknown): Promise<void> {
    this.savedData = data;
    return Promise.resolve();
  }

  // Minimal lifecycle surface so the built bundle can run onload() in tests.
  public readonly __commands: Array<{ id: string; name: string }> = [];
  public readonly __protocolHandlers = new Map<string, (params: Record<string, string>) => unknown>();
  public __settingTab: unknown = null;

  registerEvent(_ref: EventRef): void {
    // mock
  }

  addStatusBarItem(): { setText: (text: string) => void; text: string } {
    const el = {
      text: "",
      setText(text: string) {
        el.text = text;
      },
    };
    return el;
  }

  addRibbonIcon(_icon: string, _title: string, _cb: () => void): unknown {
    return {};
  }

  addCommand(command: { id: string; name: string }): unknown {
    this.__commands.push(command);
    return command;
  }

  addSettingTab(tab: unknown): void {
    this.__settingTab = tab;
  }

  registerObsidianProtocolHandler(
    action: string,
    handler: (params: Record<string, string>) => unknown,
  ): void {
    this.__protocolHandlers.set(action, handler);
  }
}

export class PluginSettingTab {
  public app: MockApp;
  public plugin: Plugin;
  public containerEl: HTMLElement;

  constructor(app: MockApp, plugin: Plugin) {
    this.app = app;
    this.plugin = plugin;
    this.containerEl = {} as HTMLElement;
  }

  getSettingDefinitions(): unknown[] {
    return [];
  }

  getControlValue(_key: string): unknown {
    return undefined;
  }

  setControlValue(_key: string, _value: unknown): void | Promise<void> {
    // mock
  }

  update(): void {
    // mock
  }

  display(): void {
    // mock
  }
}

export interface MockDomElement {
  tag: string;
  classes: string[];
  text: string;
  value: string;
  hidden: boolean;
  attr: Record<string, string>;
  children: MockDomElement[];
  listeners: Map<string, Array<() => void>>;
  empty: () => void;
  addClass: (cls: string) => void;
  setText: (text: string) => void;
  show: () => void;
  hide: () => void;
  createEl: (
    tag: string,
    opts?: { cls?: string; text?: string; attr?: Record<string, string> },
  ) => MockDomElement;
  createDiv: (opts?: { cls?: string; text?: string }) => MockDomElement;
  createSpan: (opts?: { cls?: string; text?: string }) => MockDomElement;
  addEventListener: (event: string, cb: () => void) => void;
  dispatchEvent: (event: string) => void;
  querySelector: (selector: string) => MockDomElement | null;
}

export function createMockDomElement(
  tag = "div",
  opts?: { cls?: string; text?: string; attr?: Record<string, string> },
): MockDomElement {
  const el: MockDomElement = {
    tag,
    classes: opts?.cls ? opts.cls.split(/\s+/).filter(Boolean) : [],
    text: opts?.text ?? "",
    value: "",
    hidden: false,
    attr: opts?.attr ? { ...opts.attr } : {},
    children: [],
    listeners: new Map(),
    empty() {
      el.children = [];
      el.text = "";
      el.value = "";
    },
    addClass(cls: string) {
      for (const part of cls.split(/\s+/).filter(Boolean)) {
        if (!el.classes.includes(part)) el.classes.push(part);
      }
    },
    setText(text: string) {
      el.text = text;
    },
    show() {
      el.hidden = false;
    },
    hide() {
      el.hidden = true;
    },
    createEl(childTag, childOpts) {
      const child = createMockDomElement(childTag, childOpts);
      el.children.push(child);
      return child;
    },
    createDiv(childOpts) {
      return el.createEl("div", childOpts);
    },
    createSpan(childOpts) {
      return el.createEl("span", childOpts);
    },
    addEventListener(event: string, cb: () => void) {
      const list = el.listeners.get(event) ?? [];
      list.push(cb);
      el.listeners.set(event, list);
    },
    dispatchEvent(event: string) {
      for (const cb of el.listeners.get(event) ?? []) {
        cb();
      }
    },
    querySelector(selector: string): MockDomElement | null {
      const clsMatch = selector.startsWith(".") ? selector.slice(1) : null;
      const walk = (node: MockDomElement): MockDomElement | null => {
        for (const child of node.children) {
          if (clsMatch ? child.classes.includes(clsMatch) : child.tag === selector) {
            return child;
          }
          const nested = walk(child);
          if (nested) return nested;
        }
        return null;
      };
      return walk(el);
    },
  };
  return el;
}

export class ButtonComponent {
  public text = "";
  public cta = false;
  public destructive = false;
  public disabled = false;
  private clickHandler: (() => void) | null = null;

  setButtonText(text: string): this {
    this.text = text;
    return this;
  }

  setCta(): this {
    this.cta = true;
    return this;
  }

  setDestructive(): this {
    this.destructive = true;
    return this;
  }

  setDisabled(disabled: boolean): this {
    this.disabled = disabled;
    return this;
  }

  onClick(cb: () => void): this {
    this.clickHandler = cb;
    return this;
  }

  click(): void {
    if (!this.disabled) {
      this.clickHandler?.();
    }
  }
}

export class Modal {
  public static lastOpened: Modal | null = null;
  public app: MockApp;
  public contentEl: HTMLElement;
  public title = "";
  public isOpen = false;

  constructor(app: MockApp) {
    this.app = app;
    this.contentEl = createMockDomElement("div") as unknown as HTMLElement;
  }

  onOpen(): void {
    // subclass override
  }

  onClose(): void {
    // subclass override
  }

  open(): void {
    this.isOpen = true;
    Modal.lastOpened = this;
    this.onOpen();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.onClose();
  }

  setTitle(title: string): this {
    this.title = title;
    return this;
  }
}

export class Setting {
  public static instances: Setting[] = [];
  public name = "";
  public desc = "";
  public buttons: ButtonComponent[] = [];
  public containerEl: HTMLElement;

  constructor(containerEl: HTMLElement) {
    this.containerEl = containerEl;
    Setting.instances.push(this);
  }

  setName(name: string): this {
    this.name = name;
    return this;
  }

  setDesc(desc: string): this {
    this.desc = desc;
    return this;
  }

  addButton(cb: (btn: ButtonComponent) => void): this {
    const btn = new ButtonComponent();
    cb(btn);
    this.buttons.push(btn);
    return this;
  }
}
