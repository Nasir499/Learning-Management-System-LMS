import http from 'node:http';
import mongoose from '../server/node_modules/mongoose/index.js';
import jwt from '../server/node_modules/jsonwebtoken/index.js';

// Provide non-secret placeholders if env vars are absent so importing server.js
// and signing JWTs / Cloudinary params works in local sandboxed runs.
process.env.RAZORPAY_KEY_ID ||= 'rzp_test_local_benchmark';
process.env.RAZORPAY_SECRET ||= 'rzp_secret_local_benchmark';
process.env.JWT_SECRET ||= 'jwt_secret_local_benchmark';
process.env.JWT_EXPIRY ||= '1h';
process.env.CLOUDINARY_CLOUD_NAME ||= 'bench_cloud';
process.env.CLOUDINARY_API_KEY ||= 'bench_api_key';
process.env.CLOUDINARY_API_SECRET ||= 'bench_api_secret';
process.env.PORT ||= '0';

// server/server.js starts app.listen() and calls connectionToDb() on import,
// which calls process.exit(1) if MongoDB is unavailable. Guard against that
// only during in-process benchmark/test startup.
const originalExit = process.exit.bind(process);
let suppressDbExit = true;
process.exit = (code = 0) => {
  if (suppressDbExit && code === 1) {
    return undefined;
  }
  return originalExit(code);
};

// Prevent server/server.js from leaving a stray listening socket open or hanging
// on mongoose.connect() when imported to initialize `razorpay` and `cloudinary`.
const originalServerListen = http.Server.prototype.listen;
const originalMongooseConnect = mongoose.connect.bind(mongoose);
const strayServers = [];
http.Server.prototype.listen = function (...args) {
  strayServers.push(this);
  return originalServerListen.apply(this, args);
};
mongoose.connect = async () => ({ connection: { host: 'in-memory-mock' } });

const { razorpay } = await import('../server/server.js');
const { default: app } = await import('../server/app.js');

http.Server.prototype.listen = originalServerListen;
mongoose.connect = originalMongooseConnect;
for (const s of strayServers) {
  s.close();
}

const { default: User } = await import('../server/models/user.model.js');
const { default: Course } = await import('../server/models/course.model.js');
const { default: Payment } = await import('../server/models/payment.model.js');
const { default: Payout } = await import('../server/models/payout.model.js');

export const FIXTURE_IDS = {
  adminId: '650000000000000000000001',
  subscriberId: '650000000000000000000002',
  freeUserId: '650000000000000000000003',
  courseId: '650000000000000000000101',
  secondCourseId: '650000000000000000000102',
};

function createChainableQuery(value) {
  const query = {
    select() {
      return query;
    },
    populate() {
      return query;
    },
    sort() {
      return query;
    },
    lean() {
      return query;
    },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    },
    catch(reject) {
      return Promise.resolve(value).catch(reject);
    },
  };
  return query;
}

export function installInMemoryMocks() {
  const now = new Date();
  const users = new Map([
    [
      FIXTURE_IDS.adminId,
      {
        _id: FIXTURE_IDS.adminId,
        id: FIXTURE_IDS.adminId,
        fullName: 'Benchmark Admin',
        email: 'admin@lms-bench.local',
        role: 'ADMIN',
        subscription: { id: 'sub_admin', status: 'active' },
        enrolledCourses: [],
        activeSessions: [{ sessionId: 'bench-session-admin', createdAt: now }],
        async generateJWTToken(sessionId) {
          return jwt.sign(
            { id: this._id, email: this.email, subscription: this.subscription, role: this.role, sessionId },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRY }
          );
        },
      },
    ],
    [
      FIXTURE_IDS.subscriberId,
      {
        _id: FIXTURE_IDS.subscriberId,
        id: FIXTURE_IDS.subscriberId,
        fullName: 'Benchmark Subscriber',
        email: 'subscriber@lms-bench.local',
        role: 'USER',
        subscription: { id: 'sub_active', status: 'active' },
        enrolledCourses: [{ courseId: FIXTURE_IDS.courseId, purchasedAt: now, paymentId: 'pay_bench_1' }],
        activeSessions: [{ sessionId: 'bench-session-user', createdAt: now }],
        async generateJWTToken(sessionId) {
          return jwt.sign(
            { id: this._id, email: this.email, subscription: this.subscription, role: this.role, sessionId },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRY }
          );
        },
      },
    ],
    [
      FIXTURE_IDS.freeUserId,
      {
        _id: FIXTURE_IDS.freeUserId,
        id: FIXTURE_IDS.freeUserId,
        fullName: 'Benchmark Free User',
        email: 'free@lms-bench.local',
        role: 'USER',
        subscription: { id: '', status: 'inactive' },
        enrolledCourses: [],
        activeSessions: [{ sessionId: 'bench-session-free', createdAt: now }],
        async generateJWTToken(sessionId) {
          return jwt.sign(
            { id: this._id, email: this.email, subscription: this.subscription, role: this.role, sessionId },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRY }
          );
        },
      },
    ],
  ]);

  const courses = new Map([
    [
      FIXTURE_IDS.courseId,
      {
        _id: FIXTURE_IDS.courseId,
        title: 'Full-Stack Systems Architecture',
        description: 'Production backend, caching, and distributed systems.',
        category: 'Software Engineering',
        price: 1499,
        createdBy: 'Benchmark Admin',
        numberOfLectures: 2,
        thumbnail: { public_id: 'lms/course1', secure_url: 'https://example.com/course1.jpg' },
        lectures: [
          {
            _id: '650000000000000000000201',
            title: 'Event Loop & Non-Blocking I/O',
            description: 'Deep dive into Node.js concurrency.',
            lecture: { public_id: 'lms/lec1', secure_url: 'https://example.com/lec1.mp4' },
          },
          {
            _id: '650000000000000000000202',
            title: 'Database Indexing & Query Plans',
            description: 'Optimizing read/write paths.',
            lecture: { public_id: 'lms/lec2', secure_url: 'https://example.com/lec2.mp4' },
          },
        ],
      },
    ],
    [
      FIXTURE_IDS.secondCourseId,
      {
        _id: FIXTURE_IDS.secondCourseId,
        title: 'Applied Machine Learning',
        description: 'End-to-end model training and deployment.',
        category: 'Data Science',
        price: 1999,
        createdBy: 'Benchmark Admin',
        numberOfLectures: 1,
        thumbnail: { public_id: 'lms/course2', secure_url: 'https://example.com/course2.jpg' },
        lectures: [
          {
            _id: '650000000000000000000203',
            title: 'Feature Engineering Pipelines',
            description: 'Deterministic preprocessing.',
            lecture: { public_id: 'lms/lec3', secure_url: 'https://example.com/lec3.mp4' },
          },
        ],
      },
    ],
  ]);

  const payments = [
    {
      _id: '650000000000000000000301',
      razorpay_payment_id: 'pay_bench_001',
      razorpay_subscription_id: 'sub_bench_001',
      razorpay_signature: 'sig_bench_001',
      createdAt: now,
    },
    {
      _id: '650000000000000000000302',
      razorpay_payment_id: 'pay_bench_002',
      razorpay_subscription_id: 'order_bench_002',
      razorpay_signature: 'sig_bench_002',
      createdAt: now,
    },
  ];

  const payouts = [
    {
      _id: '650000000000000000000401',
      instructor: { _id: FIXTURE_IDS.adminId, fullName: 'Benchmark Admin', email: 'admin@lms-bench.local', walletBalance: 1199.2 },
      course: { _id: FIXTURE_IDS.courseId, title: 'Full-Stack Systems Architecture', price: 1499 },
      coursePrice: 1499,
      instructorEarnings: 1199.2,
      adminCommission: 299.8,
      status: 'PENDING',
      createdAt: now,
    },
  ];

  User.findById = (id) => createChainableQuery(users.get(String(id)) || null);
  User.findOne = (filter = {}) => {
    if (filter.email) {
      const match = [...users.values()].find((u) => u.email === filter.email) || null;
      return createChainableQuery(match);
    }
    return createChainableQuery(null);
  };
  User.countDocuments = async (filter = {}) => {
    if (filter.role === 'USER' && filter['subscription.status'] === 'active') return 1;
    if (filter.role === 'USER') return 2;
    if (filter.role === 'INSTRUCTOR') return 1;
    return users.size;
  };

  Course.find = () => createChainableQuery([...courses.values()]);
  Course.findById = (id) => createChainableQuery(courses.get(String(id)) || null);

  Payment.find = () => createChainableQuery(payments);
  Payout.find = () => createChainableQuery(payouts);

  razorpay.orders = {
    async create(options) {
      return {
        id: `order_bench_${Date.now()}`,
        entity: 'order',
        amount: options.amount,
        currency: options.currency || 'INR',
        receipt: options.receipt,
        status: 'created',
      };
    },
  };
}

export function createAuthTokens() {
  return {
    adminToken: jwt.sign(
      {
        id: FIXTURE_IDS.adminId,
        email: 'admin@lms-bench.local',
        role: 'ADMIN',
        subscription: { id: 'sub_admin', status: 'active' },
        sessionId: 'bench-session-admin',
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRY }
    ),
    subscriberToken: jwt.sign(
      {
        id: FIXTURE_IDS.subscriberId,
        email: 'subscriber@lms-bench.local',
        role: 'USER',
        subscription: { id: 'sub_active', status: 'active' },
        sessionId: 'bench-session-user',
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRY }
    ),
    freeUserToken: jwt.sign(
      {
        id: FIXTURE_IDS.freeUserId,
        email: 'free@lms-bench.local',
        role: 'USER',
        subscription: { id: '', status: 'inactive' },
        sessionId: 'bench-session-free',
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRY }
    ),
  };
}

export async function startHarnessServer() {
  const dbConnected = mongoose.connection.readyState === 1;
  if (!dbConnected) {
    installInMemoryMocks();
  }

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    app,
    server,
    baseUrl,
    dbConnected,
    tokens: createAuthTokens(),
    async close() {
      suppressDbExit = false;
      process.exit = originalExit;
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
