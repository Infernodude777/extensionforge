import { type Extension, type InsertExtension, extensions } from "@shared/schema";
import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import { eq, desc } from "drizzle-orm";

const sqlite = new Database("data.db");
sqlite.pragma("journal_mode = WAL");

export const db = drizzle(sqlite);

export interface IStorage {
  getExtensions(): Promise<Extension[]>;
  getExtension(id: number): Promise<Extension | undefined>;
  createExtension(ext: InsertExtension): Promise<Extension>;
  updateExtension(id: number, updates: Partial<InsertExtension>): Promise<Extension | undefined>;
  deleteExtension(id: number): Promise<void>;
}

export class DatabaseStorage implements IStorage {
  async getExtensions(): Promise<Extension[]> {
    return db.select().from(extensions).orderBy(desc(extensions.id)).all();
  }

  async getExtension(id: number): Promise<Extension | undefined> {
    return db.select().from(extensions).where(eq(extensions.id, id)).get();
  }

  async createExtension(ext: InsertExtension): Promise<Extension> {
    return db.insert(extensions).values(ext).returning().get();
  }

  async updateExtension(id: number, updates: Partial<InsertExtension>): Promise<Extension | undefined> {
    return db.update(extensions).set(updates).where(eq(extensions.id, id)).returning().get();
  }

  async deleteExtension(id: number): Promise<void> {
    db.delete(extensions).where(eq(extensions.id, id)).run();
  }
}

export const storage = new DatabaseStorage();
