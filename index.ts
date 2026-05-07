import { Bot, Context, session } from "grammy";
import { Database } from "bun:sqlite";

const bot = new Bot(process.env.BOT_TOKEN!);
const db = new Database("calorie_bot.sqlite");

db.run(`
CREATE TABLE IF NOT EXISTS users (
  telegram_id INTEGER PRIMARY KEY,
  age INTEGER,
  weight REAL,
  height REAL,
  sex TEXT,
  activity_level TEXT,
  bmr REAL,
  tdee REAL
)
`);

db.run(`
CREATE TABLE IF NOT EXISTS meals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  raw_text TEXT,
  calories_estimated INTEGER DEFAULT 0,
  timestamp TEXT
)
`);

type SessionData = {
  step?: string;
  profile?: any;
};

type MyContext = Context & {
  session: SessionData;
};

bot.use(session({
  initial: (): SessionData => ({})
}));

function calculateBMR(weight: number, height: number, age: number, sex: string) {
  if (sex === "male") {
    return 10 * weight + 6.25 * height - 5 * age + 5;
  }

  return 10 * weight + 6.25 * height - 5 * age - 161;
}

function calculateTDEE(bmr: number, activity: string) {
  const levels: Record<string, number> = {
    low: 1.2,
    light: 1.375,
    medium: 1.55,
    high: 1.725,
  };

  return bmr * (levels[activity] || 1.2);
}

bot.command("start", async (ctx) => {
  await ctx.reply(
    "Привіт! Я бот для підрахунку калорій.\n\nКоманди:\n/set_profile — створити профіль\n/add_meal — додати їжу\n/today — переглянути їжу за сьогодні"
  );
});

bot.command("set_profile", async (ctx: MyContext) => {
  ctx.session.step = "age";
  ctx.session.profile = {};
  await ctx.reply("Введіть ваш вік:");
});

bot.command("add_meal", async (ctx: MyContext) => {
  ctx.session.step = "meal";
  await ctx.reply("Що ви їли?");
});

bot.command("today", async (ctx) => {
  const userId = ctx.from?.id;
  if (!userId) return;

  const today = new Date().toISOString().slice(0, 10);

  const meals = db.query(`
    SELECT raw_text, calories_estimated, timestamp
    FROM meals
    WHERE user_id = ? AND DATE(timestamp) = ?
    ORDER BY timestamp ASC
  `).all(userId, today) as any[];

  if (meals.length === 0) {
    await ctx.reply("Сьогодні ще немає записаних прийомів їжі.");
    return;
  }

  let total = 0;

  const list = meals.map((meal, index) => {
    total += Number(meal.calories_estimated);

    const time = new Date(meal.timestamp).toLocaleTimeString("uk-UA", {
      hour: "2-digit",
      minute: "2-digit",
    });

    return `${index + 1}. ${meal.raw_text} — ${meal.calories_estimated} kcal (${time})`;
  }).join("\n");

  await ctx.reply(`Сьогодні ви зʼїли:\n\n${list}\n\nВсього: ${total} kcal`);
});

bot.on("message:text", async (ctx: MyContext) => {
  const text = ctx.message.text;
  const userId = ctx.from?.id;

  if (!userId) return;

  if (ctx.session.step === "age") {
    ctx.session.profile.age = Number(text);
    ctx.session.step = "height";
    await ctx.reply("Введіть зріст у см:");
    return;
  }

  if (ctx.session.step === "height") {
    ctx.session.profile.height = Number(text);
    ctx.session.step = "weight";
    await ctx.reply("Введіть вагу у кг:");
    return;
  }

  if (ctx.session.step === "weight") {
    ctx.session.profile.weight = Number(text);
    ctx.session.step = "sex";
    await ctx.reply("Введіть стать: male або female");
    return;
  }

  if (ctx.session.step === "sex") {
    ctx.session.profile.sex = text.toLowerCase();
    ctx.session.step = "activity";
    await ctx.reply("Введіть рівень активності: low, light, medium або high");
    return;
  }

  if (ctx.session.step === "activity") {
    const profile = ctx.session.profile;
    profile.activity_level = text.toLowerCase();

    const bmr = calculateBMR(
      profile.weight,
      profile.height,
      profile.age,
      profile.sex
    );

    const tdee = calculateTDEE(bmr, profile.activity_level);

    db.run(`
      INSERT INTO users 
      (telegram_id, age, weight, height, sex, activity_level, bmr, tdee)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(telegram_id) DO UPDATE SET
        age = excluded.age,
        weight = excluded.weight,
        height = excluded.height,
        sex = excluded.sex,
        activity_level = excluded.activity_level,
        bmr = excluded.bmr,
        tdee = excluded.tdee
    `,
      userId,
      profile.age,
      profile.weight,
      profile.height,
      profile.sex,
      profile.activity_level,
      bmr,
      tdee
    );

    ctx.session.step = undefined;
    ctx.session.profile = {};

    await ctx.reply(
      `Профіль збережено ✅\n\nBMR: ${Math.round(bmr)} kcal\nTDEE: ${Math.round(tdee)} kcal`
    );
    return;
  }

  if (ctx.session.step === "meal") {
    db.run(`
      INSERT INTO meals 
      (user_id, raw_text, calories_estimated, timestamp)
      VALUES (?, ?, ?, ?)
    `,
      userId,
      text,
      0,
      new Date().toISOString()
    );

    ctx.session.step = undefined;

    await ctx.reply("Прийом їжі збережено ✅");
    return;
  }
});

bot.start();

console.log("Bot started ✅");