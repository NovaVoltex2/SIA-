import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CategoriesRepository } from './categories.repository.js';
import type { Category } from './network.types.js';
import type { CreateCategoryInput, UpdateCategoryInput } from './network.schemas.js';

@Injectable()
export class CategoriesService {
  constructor(private readonly categories: CategoriesRepository) {}

  listActive(): Promise<Category[]> {
    return this.categories.list({ activeOnly: true });
  }

  listAll(): Promise<Category[]> {
    return this.categories.list({ activeOnly: false });
  }

  create(input: CreateCategoryInput): Promise<Category> {
    return this.categories.create(input);
  }

  async update(slug: string, changes: UpdateCategoryInput): Promise<Category> {
    const category = await this.categories.update(slug, changes);
    if (!category) throw new NotFoundException('Category not found');
    return category;
  }

  /** 400 naming every slug that isn't an active category. */
  async assertUsable(slugs: readonly string[]) {
    const unusable = await this.categories.findUnusable(slugs);
    if (unusable.length > 0) {
      throw new BadRequestException(`Unknown or inactive categories: ${unusable.join(', ')}`);
    }
  }
}
