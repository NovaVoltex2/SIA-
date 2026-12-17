/**
 * Seeds SIA Network. Safe to run again: existing data is left as it is.
 *
 *   pnpm run seed:network              # default categories (any environment)
 *   pnpm run seed:network -- --samples # plus synthetic sample providers (not in production)
 *
 * Sample providers are made up ("Sample ..."), verified, so the directory has content in dev.
 */
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { createLogger } from '../app.setup.js';
import { CategoriesRepository } from '../network/categories.repository.js';
import { DEFAULT_CATEGORIES } from '../network/default-categories.js';
import { ProvidersRepository, type NewProvider } from '../network/providers.repository.js';

const logger = new Logger('seed-network');

const SAMPLE_PROVIDERS: (NewProvider & { services: { name: string; categories: string[]; hours?: string }[] })[] = [
  {
    name: 'Sample Student Counselling Service',
    type: 'counselling',
    description: 'Free and confidential counselling for students (synthetic sample data).',
    categories: ['mental-health'],
    locations: [{ label: 'Main campus, Block A', city: 'Buea', region: 'South-West' }],
    contact: { email: 'counselling@sample.invalid', phone: '+237600000001' },
    acceptingReferrals: true,
    services: [
      { name: 'One-to-one counselling', categories: ['mental-health'], hours: 'Mon–Fri 8:00–16:00' },
      { name: 'Grief support group', categories: ['mental-health'], hours: 'Wednesdays 14:00' },
    ],
  },
  {
    name: 'Sample Human Rights Desk',
    type: 'rights_person',
    description: 'Human-rights resource persons who take reports and advise students (synthetic sample data).',
    categories: ['discrimination', 'harassment', 'sexual-violence'],
    locations: [{ label: 'Faculty of Law, Room 12', city: 'Buea', region: 'South-West' }],
    contact: { email: 'rights@sample.invalid', whatsapp: '+237600000002' },
    acceptingReferrals: true,
    services: [{ name: 'Confidential reporting and advice', categories: ['harassment', 'discrimination'] }],
  },
  {
    name: 'Sample Legal Aid Clinic',
    type: 'legal',
    description: 'Free legal advice for students (synthetic sample data).',
    categories: ['legal'],
    locations: [{ label: 'Town centre', city: 'Limbe', region: 'South-West' }],
    contact: { phone: '+237600000003', website: 'https://legal-aid.sample.invalid' },
    acceptingReferrals: true,
    services: [{ name: 'Legal consultation', categories: ['legal', 'housing'], hours: 'Tue and Thu 9:00–13:00' }],
  },
  {
    name: 'Sample Health Centre',
    type: 'health',
    description: 'Campus health centre for consultations and first aid (synthetic sample data).',
    categories: ['health', 'disability'],
    locations: [{ label: 'Main campus, near the library', city: 'Buea', region: 'South-West' }],
    contact: { phone: '+237600000004' },
    acceptingReferrals: true,
    services: [{ name: 'General consultation', categories: ['health'], hours: 'Every day 7:30–20:00' }],
  },
];

async function main() {
  const withSamples = process.argv.includes('--samples');
  if (withSamples && process.env.NODE_ENV === 'production') {
    throw new Error('Sample providers are synthetic data: not seeded in production');
  }

  const app = await NestFactory.createApplicationContext(AppModule, { logger: createLogger() });
  try {
    const categories = app.get(CategoriesRepository);
    let created = 0;
    for (const category of DEFAULT_CATEGORIES) {
      if (await categories.createIfMissing(category)) created++;
    }
    logger.log(`categories: ${created} created, ${DEFAULT_CATEGORIES.length - created} already there`);

    if (withSamples) {
      const providers = app.get(ProvidersRepository);
      let added = 0;
      for (const { services, ...sample } of SAMPLE_PROVIDERS) {
        const existing = await providers.search({
          q: `"${sample.name}"`,
          listedOnly: false,
          includeArchived: true,
          page: 1,
          limit: 1,
        });
        if (existing.items.some((item) => item.name === sample.name)) continue;
        const provider = await providers.create({
          ...sample,
          verification: { status: 'verified', by: 'seed', at: new Date(), note: 'Synthetic sample' },
        });
        for (const service of services) {
          await providers.addService(provider.id, { ...service, active: true });
        }
        added++;
      }
      logger.log(`sample providers: ${added} created`);
    }
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  logger.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
