import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/**
 * `embedding_spaces`: the embedding models whose vectors are kept complete for every document,
 * besides the environment's: ones being prepared, the one in use, and earlier ones kept to go
 * back to. Discarding a space removes its row and its vectors.
 */
@Schema({ collection: 'embedding_spaces', versionKey: false })
export class EmbeddingSpaceEntity {
  /** `embeddingSpace().id`, as stored with each chunk. */
  @Prop({ type: String })
  _id: string;

  @Prop({ type: String, required: true })
  provider: string;

  @Prop({ type: String, required: true })
  model: string;

  @Prop({ type: Number, required: true })
  dimensions: number;

  /** Relevance threshold for this model's scores. */
  @Prop({ type: Number, required: true })
  minScore: number;

  @Prop({ type: String, required: true })
  createdBy: string;

  @Prop({ type: Date, required: true })
  createdAt: Date;

  /** Why the last re-indexing run stopped, cleared when one finishes. */
  @Prop({ type: String })
  lastError?: string;
}
export const EmbeddingSpaceSchema = SchemaFactory.createForClass(EmbeddingSpaceEntity);
