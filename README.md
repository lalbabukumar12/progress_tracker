# Progress Tracker

**Progress Tracker** is a full-stack web application built for students, coding clubs, and colleges to monitor, benchmark, and grow their competitive programming and open-source development skills in one unified workspace.

Instead of switching across multiple coding platforms to track progress, Progress Tracker aggregates live statistics, contest ratings, problem-solving breakdowns, and repository metrics from **LeetCode**, **Codeforces**, **GeeksforGeeks**, **CodeChef**, and **GitHub**. It normalizes activity across all five platforms into a standardized **Composite Score (0–100)**, powers college-level and global leaderboards, enables head-to-head student comparisons, and provides an integrated **Contest Calendar**, **Real-Time Community Chat**, and **Online Code IDE**.

---

## Features

- **Multi-Platform Sync:** Aggregates live stats across LeetCode (including contest rating), Codeforces, GeeksforGeeks, CodeChef, and GitHub using parallel requests, keep-alive connection pooling, and TTL caching.
- **Analytics Dashboard:** Visualizes Codeforces rating history, LeetCode difficulty breakdown, and GitHub top repositories with Chart.js, plus recent solved questions.
- **Leaderboard & Monthly Spotlight:** Ranks students by a normalized composite score (`0–100`) with college filtering, sortable columns, and monthly top performer / most improved tracking:
  - LeetCode (`25%`)
  - Codeforces (`20%`)
  - GeeksforGeeks (`20%`)
  - GitHub (`20%`)
  - CodeChef (`15%`)
- **Student Directory & Comparison:** Searchable, paginated directory with branch/section/college filters and side-by-side 1v1 student comparison.
- **Contest Calendar:** Upcoming contest schedule aggregated from LeetCode, Codeforces, CodeChef, and GeeksforGeeks.
- **Live Chat & Code IDE:** Real-time community chat powered by Socket.IO and an in-browser Monaco Editor with Judge0 code execution (Python, C++, Java).

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, Vite, Tailwind CSS v4, Chart.js, Monaco Editor, Socket.IO Client |
| **Backend** | Node.js, Express, Mongoose, Socket.IO, Helmet, Compression |
| **Database** | MongoDB (Local or MongoDB Atlas) |
| **Execution** | Judge0 API (RapidAPI) |

---

## Project Structure

```text
progress-tracker/
├── api/                         # Vercel serverless entry point
├── client/                      # React + Vite frontend
│   ├── src/
│   │   ├── components/          # Navbar, ThemeSwitcher, SkeletonLoader, MultiSelectDropdown
│   │   ├── config/              # API base URL config
│   │   ├── context/             # Dark/Light theme context
│   │   ├── pages/               # Home, Dashboard, Leaderboard, Compare, Contests, Chat, IDE, Profile, Login
│   │   └── utils/               # Cached query hook & debounce hook
│   ├── .env.example
│   ├── package.json
│   ├── vercel.json
│   └── vite.config.js
├── server/                      # Express + Socket.IO backend
│   ├── scripts/                 # Utility scripts (computeMonthlyTopPerformers.js)
│   └── src/
│       ├── config/              # DB connection & scoring weights
│       ├── controllers/         # Auth, student, and code execution controllers
│       ├── middleware/          # JWT auth & rate limiting
│       ├── models/              # User, Student, StatsSnapshot, MonthlyRecord, ChatMessage
│       ├── routes/              # Auth, student, contest, and chat routes
│       ├── services/            # Platform fetchers, contest aggregator, Judge0, scoring
│       ├── utils/               # HTTP client, TTL cache, concurrency limiter, helpers
│       ├── index.js             # Express app & production static server
│       └── socket.js            # Socket.IO server
├── package.json
└── vercel.json
```

---

## Getting Started

### Prerequisites

- Node.js `v18+`
- npm `v9+`
- MongoDB (local instance or MongoDB Atlas URI)

### 1. Clone & Install

```bash
git clone https://github.com/lalbabukumar12/progress_tracker.git
cd progress-tracker
npm run install:all
```

### 2. Configure Environment Variables

```bash
cp server/.env.example server/.env
```

Edit `server/.env`:

```env
PORT=5000
MONGO_URI=mongodb://127.0.0.1:27017/progress-tracker
JWT_SECRET=your_jwt_secret_key_here
GITHUB_TOKEN=your_github_personal_access_token_here
RAPIDAPI_KEY=your_rapidapi_key_here
CLIENT_URL=http://localhost:5173
```

*(Optional)* For a separate frontend deployment, copy `client/.env.example` to `client/.env` and set `VITE_API_BASE_URL`.

### 3. Run in Development

```bash
npm run dev
```

- **Frontend:** `http://localhost:5173`
- **Backend:** `http://localhost:5000`

### 4. Run in Production

```bash
npm run build --prefix client
NODE_ENV=production npm start
```

### 5. Optional Scripts

Compute monthly top performers and score deltas:

```bash
node server/scripts/computeMonthlyTopPerformers.js
```

---

## API Overview

| Method | Endpoint | Auth | Description |
| :--- | :--- | :---: | :--- |
| `POST` | `/api/auth/register` | No | Register a new account |
| `POST` | `/api/auth/login` | No | Authenticate and receive JWT |
| `GET` | `/api/students` | No | List students (supports `?page=&limit=`) |
| `GET` | `/api/leaderboard` | No | Leaderboard rankings |
| `GET` | `/api/students/:id` | No | Get student details and stats |
| `GET` | `/api/students/me` | Yes | Get logged-in student's profile |
| `PUT` | `/api/students/me` | Yes | Update profile and platform handles |
| `POST` | `/api/students/:id/refresh-stats` | Yes | Refresh platform stats (`?force=true` bypasses cache) |
| `POST` | `/api/students/refresh-all` | Yes | Bulk refresh all students (5 concurrent) |
| `GET` | `/api/students/compare` | No | Compare two students (`?a=id1&b=id2`) |
| `GET` | `/api/monthly-top-performers` | No | Top performers and most improved for a month |
| `GET` | `/api/contests/upcoming` | No | Upcoming contests (`?refresh=true` bypasses cache) |
| `GET` | `/api/chat/history` | No | Fetch room chat history |
| `POST` | `/api/execute` | Yes | Execute code via Judge0 |
| `GET` | `/api/health` | No | Server health check |

---

## Contributors

- **Lalbabu Kumar**
- **Krishna Gupta**
- **Kushagra Mishra**
- **Gyanendra Singh**
