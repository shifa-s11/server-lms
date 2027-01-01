import mongoose, { Document, Model, Schema } from "mongoose";

export const MAX_MESSAGES_PER_THREAD = 30; // 15 user + 15 AI turns

export interface ChatMessageItem {
  role: "human" | "ai";
  content: string;
  sources?: {
    type: string;
    sourceId: string;
    courseId?: string;
    courseName?: string;
    lessonId?: string;
    lessonTitle?: string;
    videoSection?: string;
    score?: number;
  }[];
  createdAt?: Date;
}

export interface ChatSession extends Document {
  userId: mongoose.Types.ObjectId;
  courseId: mongoose.Types.ObjectId;
  title: string;
  messages: ChatMessageItem[];
  createdAt: Date;
  updatedAt: Date;
}

const chatMessageSchema = new Schema<ChatMessageItem>(
  {
    role: {
      type: String,
      enum: ["human", "ai"],
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    sources: {
      type: [
        {
          type: { type: String },
          sourceId: String,
          courseId: String,
          courseName: String,
          lessonId: String,
          lessonTitle: String,
          videoSection: String,
          score: Number,
        },
      ],
      default: undefined,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const chatSessionSchema = new Schema<ChatSession>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    courseId: {
      type: Schema.Types.ObjectId,
      ref: "Course",
      required: true,
      index: true,
    },
    title: {
      type: String,
      default: "New Chat",
      maxlength: 80,
    },
    messages: {
      type: [chatMessageSchema],
      default: [],
    },
  },
  { timestamps: true }
);

// Compound index for fast thread list queries per user + course
chatSessionSchema.index({ userId: 1, courseId: 1, updatedAt: -1 });

// Auto-delete threads untouched for 90 days (3 months) to keep MongoDB clean
chatSessionSchema.index(
  { updatedAt: 1 },
  { expireAfterSeconds: 60 * 60 * 24 * 90 }
);

const ChatSessionModel: Model<ChatSession> = mongoose.model<ChatSession>(
  "ChatSession",
  chatSessionSchema
);

export default ChatSessionModel;
