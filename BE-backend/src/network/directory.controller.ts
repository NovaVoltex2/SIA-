import { Controller, Get, Param, Query } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { objectId } from '../users/users.schemas.js';
import { CategoriesService } from './categories.service.js';
import { directoryQuerySchema, type DirectoryQuery } from './network.schemas.js';
import { ProvidersService } from './providers.service.js';

/** Open to everyone (students browse before signing up): verified providers only. */
@ApiTags('directory')
@Public()
@Controller()
export class DirectoryController {
  constructor(
    private readonly providers: ProvidersService,
    private readonly categories: CategoriesService,
  ) {}

  @ApiOperation({ summary: 'List the help categories' })
  @Get('categories')
  @ApiOkResponse({ description: 'Active categories, by label' })
  listCategories() {
    return this.categories.listActive();
  }

  @ApiOperation({
    summary: 'Search the provider directory',
    description: 'Verified providers only. `q` searches names and descriptions of providers and their services.',
  })
  @Get('providers')
  @ApiOkResponse({ description: '{ items, page, limit, total }; by relevance with q, else by name' })
  search(@Query({ schema: directoryQuerySchema }) query: DirectoryQuery) {
    return this.providers.searchDirectory(query);
  }

  @ApiOperation({ summary: 'Get a provider from the directory' })
  @Get('providers/:id')
  @ApiNotFoundResponse({ description: 'No such verified provider' })
  get(@Param('id', { schema: objectId }) id: string) {
    return this.providers.getListed(id);
  }
}
