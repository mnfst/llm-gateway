import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ModelCatalogSnapshot } from '../entities/model-catalog-snapshot.entity';

const ROW_ID = 'current';
const compress = promisify(gzip);
const decompress = promisify(gunzip);

/** A catalog document exactly as it was signed. */
export interface SignedCatalog {
  body: string;
  signature: string;
  etag: string | null;
}

/** Keeps the last applied catalog in the database, for the next start. */
@Injectable()
export class ModelCatalogStore {
  constructor(
    @InjectRepository(ModelCatalogSnapshot)
    private readonly repo: Repository<ModelCatalogSnapshot>,
  ) {}

  async load(url: string, maxBytes: number): Promise<SignedCatalog | null> {
    const row = await this.repo.findOne({ where: { id: ROW_ID, url } });
    if (!row) return null;
    const body = await decompress(row.body, { maxOutputLength: maxBytes });
    return { body: body.toString('utf8'), signature: row.signature, etag: row.etag };
  }

  async save(url: string, { body, signature, etag }: SignedCatalog): Promise<void> {
    await this.repo.upsert(
      {
        id: ROW_ID,
        url,
        body: await compress(body),
        signature,
        etag,
        saved_at: new Date().toISOString(),
      },
      ['id'],
    );
  }
}
