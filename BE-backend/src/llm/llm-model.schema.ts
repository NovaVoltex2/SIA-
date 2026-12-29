import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { LLM_PROVIDERS, type LlmProvider } from './llm.types.js';

/** `llm_model`: at most one row (`chat`), the chat provider picked through the API. No row: LLM_PROVIDER. */
@Schema({ collection: 'llm_model', versionKey: false })
export class LlmModelEntity {
  @Prop({ type: String })
  _id: string;

  @Prop({ type: String, enum: LLM_PROVIDERS, required: true })
  provider: LlmProvider;

  @Prop({ type: String, required: true })
  updatedBy: string;

  @Prop({ type: Date, required: true })
  updatedAt: Date;
}

export const LlmModelSchema = SchemaFactory.createForClass(LlmModelEntity);
