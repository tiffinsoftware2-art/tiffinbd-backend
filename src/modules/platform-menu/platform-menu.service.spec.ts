import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PlatformMenuService } from './platform-menu.service';

type Row = {
  id: string;
  platform: string;
  name: string;
  price: number;
  category: string | null;
};

function setup(
  rows: Row[] = [],
  websiteItems: unknown[] = [],
  websiteParts: unknown[] = [],
) {
  const repo = {
    find: jest
      .fn()
      .mockImplementation(({ where }: { where?: { platform?: string } }) =>
        Promise.resolve(
          rows.filter((r) => !where?.platform || r.platform === where.platform),
        ),
      ),
    findOneBy: jest
      .fn()
      .mockImplementation((q: Partial<Row>) =>
        Promise.resolve(
          rows.find((r) =>
            Object.entries(q).every(([k, v]) => r[k as keyof Row] === v),
          ) ?? null,
        ),
      ),
    create: jest.fn().mockImplementation((x: unknown) => x),
    save: jest.fn().mockImplementation((x: unknown) => Promise.resolve(x)),
    remove: jest.fn().mockResolvedValue(undefined),
  };
  const photos = new Map<string, { data: Buffer; mime_type: string }>();
  const imageRepo = {
    find: jest.fn().mockResolvedValue([]),
    findOneBy: jest.fn(),
    findOneByOrFail: jest
      .fn()
      .mockResolvedValue({ updated_at: new Date(1700000000000) }),
    create: jest.fn().mockImplementation((x: unknown) => x),
    save: jest
      .fn()
      .mockImplementation(
        (x: {
          platform_menu_item_id: string;
          data: Buffer;
          mime_type: string;
        }) => {
          photos.set(x.platform_menu_item_id, x);
          return Promise.resolve(x);
        },
      ),
    delete: jest.fn().mockResolvedValue({}),
  };
  const menu = {
    findAllItems: jest.fn().mockResolvedValue(websiteItems),
    getImage: jest.fn().mockResolvedValue({
      data: Buffer.from([0xff, 0xd8, 0xff]),
      mime_type: 'image/jpeg',
    }),
  };
  const websitePartRepo = {
    find: jest.fn().mockResolvedValue(websiteParts),
  };
  const platformPartRepo = {
    save: jest.fn().mockImplementation((x: unknown) => Promise.resolve(x)),
  };
  // A transaction hands out the same fake repositories.
  Object.assign(repo, {
    manager: {
      transaction: (work: (m: unknown) => Promise<void>) =>
        work({
          getRepository: (e: { name: string }) =>
            e.name === 'PlatformMenuItem' ? repo : platformPartRepo,
        }),
    },
  });
  return {
    service: new PlatformMenuService(
      repo as never,
      imageRepo as never,
      websitePartRepo as never,
      menu as never,
    ),
    repo,
    imageRepo,
    photos,
    platformPartRepo,
  };
}

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);

describe('PlatformMenuService', () => {
  it('rejects an unknown platform filter', async () => {
    const { service } = setup();
    await expect(service.findAll('WEBSITE')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('creates an item, trimming the name and blank category', async () => {
    const { service, repo } = setup();
    await service.create({
      platform: 'FOODPANDA',
      name: '  Burger ',
      category: '  ',
      price: 250,
    });
    expect(repo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        platform: 'FOODPANDA',
        name: 'Burger',
        category: null,
        price: 250,
        is_active: true,
      }),
    );
  });

  it('refuses a duplicate name on the same platform', async () => {
    const { service } = setup([
      { id: '1', platform: 'PATHAO', name: 'Burger', price: 1, category: null },
    ]);
    await expect(
      service.create({ platform: 'PATHAO', name: 'Burger', price: 99 }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('allows the same name on a different platform', async () => {
    const { service } = setup([
      { id: '1', platform: 'PATHAO', name: 'Burger', price: 1, category: null },
    ]);
    await expect(
      service.create({ platform: 'FOODIE', name: 'Burger', price: 99 }),
    ).resolves.toBeDefined();
  });

  it('404s when updating or deleting a missing item', async () => {
    const { service } = setup();
    await expect(service.update('nope', { price: 5 })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.remove('nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses renaming onto a name that already exists', async () => {
    const { service } = setup([
      { id: '1', platform: 'PATHAO', name: 'Burger', price: 1, category: null },
      { id: '2', platform: 'PATHAO', name: 'Fries', price: 1, category: null },
    ]);
    await expect(
      service.update('2', { name: 'Burger' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('copy-from-website skips names already on the platform and never overwrites', async () => {
    const website = [
      {
        name: 'Burger',
        price: '199.00',
        category: { name: 'Mains' },
        serial: 3,
      },
      { name: 'Fries', price: '99.00', category: null, serial: null },
    ];
    const { service, repo } = setup(
      [
        {
          id: '1',
          platform: 'FOODPANDA',
          name: 'Burger',
          price: 250,
          category: null,
        },
      ],
      website,
    );
    const result = await service.copyFromWebsite('FOODPANDA');
    expect(result).toEqual({ created: 1, skipped: 1, unclear: [] });
    expect(repo.save).toHaveBeenCalledWith([
      expect.objectContaining({
        platform: 'FOODPANDA',
        name: 'Fries',
        price: 99,
        category: null,
      }),
    ]);
  });

  it('copy-from-website keeps one item when the website menu repeats a name', async () => {
    const website = [
      { name: 'Corn Dog', price: '179.00', category: null, serial: 1 },
      { name: ' Corn Dog ', price: '199.00', category: null, serial: 2 },
      { name: 'Corn Dog', price: '209.00', category: null, serial: 3 },
    ];
    const { service, repo } = setup([], website);
    const result = await service.copyFromWebsite('PATHAO');
    expect(result).toEqual({ created: 1, skipped: 2, unclear: [] });
    expect(repo.save).toHaveBeenCalledWith([
      expect.objectContaining({ name: 'Corn Dog', price: 179 }),
    ]);
  });

  it('copy-from-website copies the website photo too', async () => {
    const website = [
      {
        id: 'w1',
        name: 'Burger',
        price: '199.00',
        category: null,
        serial: null,
        uploaded_image_version: 123,
      },
      { id: 'w2', name: 'Fries', price: '99.00', category: null, serial: null },
    ];
    const { service, repo, photos } = setup([], website);
    repo.save.mockImplementation((xs: { name: string; id?: string }[]) => {
      xs.forEach((x) => (x.id = `new-${x.name}`));
      return Promise.resolve(xs);
    });
    await service.copyFromWebsite('FOODPANDA');
    expect([...photos.keys()]).toEqual(['new-Burger']);
  });

  it('copy-from-website copies what each item is made from', async () => {
    const website = [
      { id: 'w1', name: 'Fried rice', price: '199.00', category: null },
      { id: 'w2', name: 'Water', price: '20.00', category: null },
    ];
    const parts = [
      { menu_item_id: 'w1', core_item_id: 'c1', quantity: '2.000' },
    ];
    const { service, repo, platformPartRepo } = setup([], website, parts);
    repo.save.mockImplementation((xs: { name: string; id?: string }[]) => {
      xs.forEach((x) => (x.id = `new-${x.name}`));
      return Promise.resolve(xs);
    });
    await service.copyFromWebsite('FOODIE');
    expect(platformPartRepo.save).toHaveBeenCalledWith([
      {
        platform_menu_item_id: 'new-Fried rice',
        core_item_id: 'c1',
        quantity: 2,
      },
    ]);
  });

  it('saves a JPEG photo and refuses other files', async () => {
    const row = {
      id: '1',
      platform: 'PATHAO',
      name: 'Burger',
      price: 1,
      category: null,
    };
    const { service, photos } = setup([row]);
    await expect(
      service.setImage('1', { buffer: JPEG, size: JPEG.length }),
    ).resolves.toEqual({ uploaded_image_version: 1700000000000 });
    expect(photos.get('1')?.mime_type).toBe('image/jpeg');
    const text = Buffer.from('not an image');
    await expect(
      service.setImage('1', { buffer: text, size: text.length }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setImage('1', undefined)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('removes the photo when the item is deleted', async () => {
    const row = {
      id: '1',
      platform: 'PATHAO',
      name: 'Burger',
      price: 1,
      category: null,
    };
    const { service, imageRepo } = setup([row]);
    await service.remove('1');
    expect(imageRepo.delete).toHaveBeenCalledWith({
      platform_menu_item_id: '1',
    });
  });
});
