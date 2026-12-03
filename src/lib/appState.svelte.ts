import {
  listChildren,
  listCaregivers,
  listSessionsForChild,
  listFeedsForChild,
  listDiapersForChild,
  listContainers,
  getFamilySettings,
  getDeviceCaregiverId,
  mergeDuplicateCaregivers,
} from "./db";
import { requestSync } from "./sync";
import { DEFAULT_FAMILY_SETTINGS } from "./types";
import type { Child, Caregiver, SleepSession, Feed, Diaper, MilkContainer, FamilySettings } from "./types";

const epoch = new Date(0).toISOString();

class AppState {
  children = $state<Child[]>([]);
  caregivers = $state<Caregiver[]>([]);
  /** Includes removed caregivers, so old entries can still be named. */
  allCaregivers = $state<Caregiver[]>([]);
  deviceCaregiverId = $state<string | null>(null);
  selectedChildId = $state<string | null>(null);
  sessionsByChild = $state<Record<string, SleepSession[]>>({});
  feedsByChild = $state<Record<string, Feed[]>>({});
  diapersByChild = $state<Record<string, Diaper[]>>({});
  containers = $state<MilkContainer[]>([]);
  settings = $state<FamilySettings>({ ...DEFAULT_FAMILY_SETTINGS, createdAt: epoch, updatedAt: epoch });

  selectedChild = $derived(this.children.find((c) => c.id === this.selectedChildId) ?? null);
  selectedSessions = $derived(this.selectedChildId ? (this.sessionsByChild[this.selectedChildId] ?? []) : []);
  selectedFeeds = $derived(this.selectedChildId ? (this.feedsByChild[this.selectedChildId] ?? []) : []);
  selectedDiapers = $derived(this.selectedChildId ? (this.diapersByChild[this.selectedChildId] ?? []) : []);
  deviceCaregiver = $derived(this.caregivers.find((c) => c.id === this.deviceCaregiverId) ?? null);

  async loadChildren() {
    this.children = await listChildren();
    if (!this.selectedChildId || !this.children.some((c) => c.id === this.selectedChildId)) {
      this.selectedChildId = this.children[0]?.id ?? null;
    }
    for (const child of this.children) {
      await this.loadChild(child.id);
    }
  }

  async loadCaregivers() {
    // Names are unique: fold together any duplicates that arrived from another phone.
    if (await mergeDuplicateCaregivers()) requestSync();
    this.allCaregivers = await listCaregivers(true);
    this.caregivers = this.allCaregivers.filter((c) => !c.deletedAt);
    this.deviceCaregiverId = getDeviceCaregiverId();
    // A caregiver removed on another phone can no longer be "this device".
    if (this.deviceCaregiverId && !this.caregivers.some((c) => c.id === this.deviceCaregiverId)) {
      if (this.allCaregivers.some((c) => c.id === this.deviceCaregiverId)) this.deviceCaregiverId = null;
    }
  }

  /** Reloads one child's sleeps, feeds and diapers. */
  async loadChild(childId: string) {
    const [sessions, feeds, diapers] = await Promise.all([
      listSessionsForChild(childId),
      listFeedsForChild(childId),
      listDiapersForChild(childId),
    ]);
    this.sessionsByChild = { ...this.sessionsByChild, [childId]: sessions };
    this.feedsByChild = { ...this.feedsByChild, [childId]: feeds };
    this.diapersByChild = { ...this.diapersByChild, [childId]: diapers };
  }

  /** Kept for the Huckleberry import, which only touches sleep. */
  async loadSessions(childId: string) {
    await this.loadChild(childId);
  }

  async loadMilk() {
    this.containers = await listContainers();
    this.settings = await getFamilySettings();
  }

  /** Reloads everything shown on screen; called on start and after a sync brings in changes. */
  async reloadAll() {
    await this.loadCaregivers();
    await this.loadChildren();
    await this.loadMilk();
  }

  /** Call after any change made on this phone: refreshes the screen and sends it to the cloud. */
  async changed(childId: string | null = this.selectedChildId) {
    if (childId) await this.loadChild(childId);
    await this.loadMilk();
    requestSync();
  }

  selectChild(id: string) {
    this.selectedChildId = id;
  }

  caregiverName(id: string | null): string {
    if (!id) return "Imported";
    return this.allCaregivers.find((c) => c.id === id)?.firstName ?? "a former caregiver";
  }
}

export const appState = new AppState();
