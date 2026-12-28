import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, type HydratedDocument } from 'mongoose';
import {
  ROLES,
  USER_STATUSES,
  type Role,
  type StudentProfile,
  type UserStatus,
} from './user.types.js';

const StudentProfileSchema = new MongooseSchema<StudentProfile>(
  {
    institution: { type: String, required: true, trim: true },
    matricule: { type: String, trim: true },
    faculty: { type: String, trim: true },
  },
  { _id: false },
);

@Schema({ collection: 'users', timestamps: true })
export class UserEntity {
  @Prop({ type: String, required: true, unique: true, lowercase: true, trim: true })
  email: string;

  /** scrypt hash from PasswordHasher. Never selected unless asked for explicitly. */
  @Prop({ type: String, required: true, select: false })
  passwordHash: string;

  @Prop({ type: String, required: true, trim: true })
  displayName: string;

  @Prop({ type: [String], enum: ROLES, required: true, default: ['student'] })
  roles: Role[];

  @Prop({ type: String, enum: USER_STATUSES, required: true, default: 'active' })
  status: UserStatus;

  @Prop({ type: String, index: true })
  providerId?: string;

  /** A sub-document, not a nested path: its required fields apply only when it's present. */
  @Prop({ type: StudentProfileSchema, required: false })
  student?: StudentProfile;

  @Prop({ type: Date })
  lastLoginAt?: Date;

  /**
   * The WhatsApp number (international digits, or `lid:<id>`) linked by OTP from the web app
   * (src/whatsapp). Kept out of `User` so it never appears in API answers.
   */
  @Prop({ type: String })
  whatsappWaId?: string;

  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<UserEntity>;
export const UserSchema = SchemaFactory.createForClass(UserEntity);
UserSchema.index({ roles: 1, _id: 1 });
/** One account per WhatsApp number. */
UserSchema.index(
  { whatsappWaId: 1 },
  { unique: true, partialFilterExpression: { whatsappWaId: { $type: 'string' } } },
);
