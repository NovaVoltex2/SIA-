import { ConflictException, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CategoryEntity } from './network.schema.js';
import type { Category } from './network.types.js';

export type NewCategory = Pick<Category, 'slug' | 'label' | 'sensitivity' | 'defaultUrgency'> &
  Partial<Pick<Category, 'description' | 'active'>>;
export type CategoryChanges = Partial<Omit<NewCategory, 'slug'>>;

@Injectable()
export class CategoriesRepository implements OnModuleInit {
  constructor(
    @InjectModel(CategoryEntity.name) private readonly categories: Model<CategoryEntity>,
  ) {}

  async onModuleInit() {
    await this.categories.createIndexes();
  }

  async create(data: NewCategory): Promise<Category> {
    try {
      const doc = await this.categories.create(data);
      return toCategory(doc.toObject());
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new ConflictException(`Category "${data.slug}" already exists`);
      }
      throw error;
    }
  }

  /** Creates the category or leaves an existing one untouched (for seeding). True when created. */
  async createIfMissing(data: NewCategory): Promise<boolean> {
    const result = await this.categories.updateOne(
      { slug: data.slug },
      { $setOnInsert: { active: true, ...data } },
      { upsert: true },
    );
    return result.upsertedCount === 1;
  }

  async findBySlug(slug: string): Promise<Category | null> {
    const row = await this.categories.findOne({ slug }).lean<CategoryEntity>();
    return row ? toCategory(row) : null;
  }

  async list(options: { activeOnly: boolean }): Promise<Category[]> {
    const rows = await this.categories
      .find(options.activeOnly ? { active: true } : {})
      .sort({ label: 1 })
      .lean<CategoryEntity[]>();
    return rows.map(toCategory);
  }

  async update(slug: string, changes: CategoryChanges): Promise<Category | null> {
    const row = await this.categories
      .findOneAndUpdate({ slug }, { $set: changes }, { new: true, runValidators: true })
      .lean<CategoryEntity>();
    return row ? toCategory(row) : null;
  }

  /** The given slugs that don't name an active category. */
  async findUnusable(slugs: readonly string[]): Promise<string[]> {
    if (slugs.length === 0) return [];
    const found = await this.categories
      .find({ slug: { $in: slugs }, active: true }, { slug: 1 })
      .lean<{ slug: string }[]>();
    const usable = new Set(found.map((row) => row.slug));
    return slugs.filter((slug) => !usable.has(slug));
  }
}

function toCategory(row: CategoryEntity): Category {
  const category: Category = {
    slug: row.slug,
    label: row.label,
    sensitivity: row.sensitivity,
    defaultUrgency: row.defaultUrgency,
    active: row.active,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.description) category.description = row.description;
  return category;
}
