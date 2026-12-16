require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const path = require('path');
const OpenAI = require('openai');

// ============ КОНФИГУРАЦИЯ ============

const BOT_TOKEN = process.env.BOT_TOKEN;
const USERS = {
  [process.env.USER1_ID]: { name: process.env.USER1_NAME || 'Игрок 1', id: process.env.USER1_ID },
  [process.env.USER2_ID]: { name: process.env.USER2_NAME || 'Игрок 2', id: process.env.USER2_ID },
};

const ALLOWED_IDS = Object.keys(USERS).map(Number);

// Инициализация бота
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

// Инициализация OpenAI (для генерации блюд)
let openai = null;
if (process.env.OPENAI_API_KEY) {
  // Строим baseURL для Cloudflare Workers AI
  // Приоритет: если есть CLOUDFLARE_ACCOUNT_ID — строим URL сами
  let baseURL;
  if (process.env.CLOUDFLARE_ACCOUNT_ID) {
    baseURL = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/v1`;
  } else if (process.env.OPENAI_BASE_URL) {
    baseURL = process.env.OPENAI_BASE_URL;
  }

  console.log('🤖 AI инициализирован');
  console.log('📍 baseURL:', baseURL);
  console.log('📦 model:', process.env.OPENAI_MODEL || '@cf/meta/llama-3.1-8b-instruct');

  openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
    baseURL: baseURL,
  });
} else {
  console.log('⚠️ OPENAI_API_KEY не задан — AI генерация блюд недоступна');
}

// ============ ХРАНИЛИЩЕ ДАННЫХ ============

const DATA_FILE = path.join(__dirname, 'data.json');

function loadData() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    }
  } catch (e) {
    console.error('Ошибка загрузки данных:', e);
  }
  return getDefaultData();
}

function saveData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function getDefaultData() {
  return {
    tasks: {}, // текущие задания
    history: [], // история заданий
    cookingIdeas: [], // последние идеи блюд
    stats: {
      tasksCompleted: {}, // { userId: count }
      tasksCancelled: {}, // { userId: count }
      mealsGenerated: {}, // { userId: count }
      firstTaskDate: null,
    },
    achievements: {}, // { userId: [achievement_ids] }
  };
}

let appData = loadData();

// Убедимся что stats и achievements есть в данных
if (!appData.stats) {
  appData.stats = { tasksCompleted: {}, tasksCancelled: {}, mealsGenerated: {}, firstTaskDate: null };
  saveData(appData);
}
if (!appData.achievements) {
  appData.achievements = {};
  saveData(appData);
}

// ============ КАТЕГОРИИ ЗАДАНИЙ ============

const TASK_CATEGORIES = {
  '🧹 Уборка': {
    icon: '🧹',
    tasks: [
      'Уборка в ванной',
      'Уборка на кухне',
      'Пропылесосить квартиру',
      'Помыть полы',
      'Вытереть пыль',
      'Уборка в спальне',
      'Уборка в гостиной',
      'Помыть окна',
      'Разобрать шкаф',
      'Убрать балкон',
    ],
  },
  '🍽️ Посуда': {
    icon: '🍽️',
    tasks: [
      'Помыть посуду',
      'Разгрузить посудомойку',
      'Загрузить посудомойку',
      'Помыть кастрюли',
      'Протереть стол на кухне',
    ],
  },
  '🛒 Покупки': {
    icon: '🛒',
    tasks: [
      'Сходить в магазин',
      'Заказать продукты онлайн',
      'Купить бытовую химию',
      'Сходить на рынок',
      'Забрать заказ с доставки',
    ],
  },
  '👕 Стирка': {
    icon: '👕',
    tasks: [
      'Постирать бельё',
      'Развесить бельё',
      'Собрать и сложить бельё',
      'Погладить одежду',
      'Отсортировать бельё для стирки',
    ],
  },
  '🐾 Питомцы': {
    icon: '🐾',
    tasks: [
      'Покормить питомца',
      'Помыть миски питомца',
      'Убрать за питомцем',
      'Погулять с питомцем',
    ],
  },
  '🔧 Другое': {
    icon: '🔧',
    tasks: [
      'Вынести мусор',
      'Полить цветы',
      'Починить что-то мелкое',
      'Оплатить счета',
      'Записаться к врачу',
      'Позвонить по важному делу',
    ],
  },
};

// Ингредиенты для готовки
const INGREDIENTS = {
  '🥩 Мясо': ['Курица', 'Индейка', 'Свинина', 'Говядина', 'Баранина', 'Фарш'],
  '🐟 Рыба': ['Лосось', 'Треска', 'Тунец', 'Креветки', 'Мидии', 'Кальмар'],
  '🥬 Овощи': ['Картофель', 'Морковь', 'Лук', 'Перец', 'Томаты', 'Брокколи', 'Цветная капуста', 'Баклажан', 'Цукини', 'Шпинат'],
  '🍚 Гарниры': ['Рис', 'Гречка', 'Макароны', 'Кускус', 'Булгур', 'Киноа', 'Картофель', 'Батат'],
  '🧀 Добавки': ['Сыр', 'Грибы', 'Оливки', 'Авокадо', 'Яйца', 'Сметана', 'Сливки'],
  '🌶️ Специи': ['Острое', 'Сладкое', 'Кислое', 'Солёное', 'Пряное', 'Нежное'],
};

const MEAL_TYPES = ['🌅 Завтрак', '☀️ Обед', '🌙 Ужин'];

// ============ ДОСТИЖЕНИЯ ============

const ACHIEVEMENTS = {
  'first_task': {
    name: '🎯 Первое задание',
    description: 'Выполни первое распределение заданий',
    icon: '🎯',
    condition: (stats) => getTotalTasks(stats) >= 1,
  },
  'task_10': {
    name: '🔟 Десяточка',
    description: 'Распредели 10 заданий',
    icon: '🔟',
    condition: (stats) => getTotalTasks(stats) >= 10,
  },
  'task_50': {
    name: '💪 Полтинник',
    description: 'Распредели 50 заданий',
    icon: '💪',
    condition: (stats) => getTotalTasks(stats) >= 50,
  },
  'task_100': {
    name: '💯 Сотня',
    description: 'Распредели 100 заданий',
    icon: '💯',
    condition: (stats) => getTotalTasks(stats) >= 100,
  },
  'first_meal': {
    name: '🍳 Первый рецепт',
    description: 'Сгенерируй первую идею блюда',
    icon: '🍳',
    condition: (stats) => getTotalMeals(stats) >= 1,
  },
  'meal_10': {
    name: '👨‍🍳 Повар',
    description: 'Сгенерируй 10 идей блюд',
    icon: '👨‍🍳',
    condition: (stats) => getTotalMeals(stats) >= 10,
  },
  'meal_25': {
    name: '🏆 Шеф-повар',
    description: 'Сгенерируй 25 идей блюд',
    icon: '🏆',
    condition: (stats) => getTotalMeals(stats) >= 25,
  },
  'all_categories': {
    name: '🌟 Универсал',
    description: 'Используй все категории заданий',
    icon: '🌟',
    condition: (stats) => getUsedCategoriesCount(stats) >= 6,
  },
  'week_streak': {
    name: '📅 Неделя вместе',
    description: 'Активно пользуйся ботом неделю',
    icon: '📅',
    condition: (stats) => getDaysSinceStart(stats) >= 7,
  },
  'month_streak': {
    name: '🗓️ Месяц вместе',
    description: 'Активно пользуйся ботом месяц',
    icon: '🗓️',
    condition: (stats) => getDaysSinceStart(stats) >= 30,
  },
};

function getTotalTasks(stats) {
  return Object.values(stats.tasksCompleted || {}).reduce((a, b) => a + b, 0);
}

function getTotalMeals(stats) {
  return Object.values(stats.mealsGenerated || {}).reduce((a, b) => a + b, 0);
}

function getUsedCategoriesCount(stats) {
  if (!stats.usedCategories) return 0;
  return Object.keys(stats.usedCategories).length;
}

function getDaysSinceStart(stats) {
  if (!stats.firstTaskDate) return 0;
  const start = new Date(stats.firstTaskDate);
  const now = new Date();
  return Math.floor((now - start) / (1000 * 60 * 60 * 24));
}

function checkAchievements(userId) {
  const stats = appData.stats;
  const userAchievements = appData.achievements[userId] || [];
  const newAchievements = [];

  for (const [id, achievement] of Object.entries(ACHIEVEMENTS)) {
    if (!userAchievements.includes(id) && achievement.condition(stats)) {
      newAchievements.push(id);
      userAchievements.push(id);
    }
  }

  if (newAchievements.length > 0) {
    appData.achievements[userId] = userAchievements;
    saveData(appData);
  }

  return newAchievements;
}

function recordTaskCompletion(userId, category) {
  if (!appData.stats.tasksCompleted) appData.stats.tasksCompleted = {};
  appData.stats.tasksCompleted[userId] = (appData.stats.tasksCompleted[userId] || 0) + 1;

  if (!appData.stats.usedCategories) appData.stats.usedCategories = {};
  appData.stats.usedCategories[category] = true;

  if (!appData.stats.firstTaskDate) {
    appData.stats.firstTaskDate = new Date().toISOString();
  }

  saveData(appData);
}

function recordMealGeneration(userId) {
  if (!appData.stats.mealsGenerated) appData.stats.mealsGenerated = {};
  appData.stats.mealsGenerated[userId] = (appData.stats.mealsGenerated[userId] || 0) + 1;
  saveData(appData);
}

function recordTaskCancellation(userId) {
  if (!appData.stats.tasksCancelled) appData.stats.tasksCancelled = {};
  appData.stats.tasksCancelled[userId] = (appData.stats.tasksCancelled[userId] || 0) + 1;
  saveData(appData);
}

// ============ СОСТОЯНИЯ ПОЛЬЗОВАТЕЛЕЙ ============

const userStates = {};

function getUserState(chatId) {
  return userStates[chatId] || { menu: 'main' };
}

function setUserState(chatId, state) {
  userStates[chatId] = state;
}

// ============ КЛАВИАТУРЫ ============

function getMainMenu() {
  return {
    keyboard: [
      ['🎲 Распределить задание'],
      ['📋 Текущие задания', '📜 История'],
      ['🍳 Что приготовить?'],
      ['📊 Статистика'],
      ['❌ Отменить задание'],
    ],
    resize_keyboard: true,
  };
}

function getBackButton() {
  return {
    keyboard: [['◀️ Назад']],
    resize_keyboard: true,
  };
}

function getCategoryKeyboard() {
  const buttons = Object.keys(TASK_CATEGORIES).map(cat => [cat]);
  buttons.push(['◀️ Назад']);
  return {
    keyboard: buttons,
    resize_keyboard: true,
  };
}

function getTaskKeyboard(category) {
  const tasks = TASK_CATEGORIES[category].tasks;
  const buttons = [];
  for (let i = 0; i < tasks.length; i += 2) {
    const row = [tasks[i]];
    if (tasks[i + 1]) row.push(tasks[i + 1]);
    buttons.push(row);
  }
  buttons.push(['◀️ Назад']);
  return {
    keyboard: buttons,
    resize_keyboard: true,
  };
}

function getMealTypeKeyboard() {
  return {
    keyboard: [
      MEAL_TYPES.map(t => [t]).flat().reduce((acc, val, i) => {
        if (i % 3 === 0) acc.push([]);
        acc[acc.length - 1].push(val);
        return acc;
      }, []),
      ['◀️ Назад'],
    ].flat().filter(r => r.length > 0).reduce((acc, val) => {
      if (typeof val === 'string') {
        if (acc.length === 0 || acc[acc.length - 1].length >= 3) acc.push([]);
        acc[acc.length - 1].push(val);
      } else {
        acc.push(val);
      }
      return acc;
    }, []),
    resize_keyboard: true,
  };
}

function getIngredientGroupKeyboard() {
  const buttons = Object.keys(INGREDIENTS).map(g => [g]);
  buttons.push(['✅ Сгенерировать идею', '◀️ Назад']);
  return {
    keyboard: buttons,
    resize_keyboard: true,
  };
}

function getIngredientKeyboard(group) {
  const items = INGREDIENTS[group];
  const buttons = [];
  for (let i = 0; i < items.length; i += 2) {
    const row = [items[i]];
    if (items[i + 1]) row.push(items[i + 1]);
    buttons.push(row);
  }
  buttons.push(['✅ Готово — сгенерировать', '◀️ Назад']);
  return {
    keyboard: buttons,
    resize_keyboard: true,
  };
}

function getStatsKeyboard() {
  return {
    keyboard: [
      ['🏆 Достижения'],
      ['📈 Общая статистика'],
      ['◀️ Назад'],
    ],
    resize_keyboard: true,
  };
}

// ============ ЛОГИКА ЗАДАНИЙ ============

function assignTask(taskName, category) {
  const users = Object.values(USERS);
  const assignedTo = users[Math.floor(Math.random() * users.length)];
  const today = new Date().toISOString().split('T')[0];

  const task = {
    task: taskName,
    category: category,
    assignedTo: assignedTo.id,
    assignedToName: assignedTo.name,
    date: today,
    status: 'active',
    createdAt: new Date().toISOString(),
  };

  appData.tasks[today] = appData.tasks[today] || [];
  appData.tasks[today].push(task);
  saveData(appData);

  return task;
}

function cancelTask(taskIndex) {
  const today = new Date().toISOString().split('T')[0];
  if (appData.tasks[today] && appData.tasks[today][taskIndex]) {
    appData.tasks[today][taskIndex].status = 'cancelled';
    appData.history.push({
      ...appData.tasks[today][taskIndex],
      cancelledAt: new Date().toISOString(),
    });
    saveData(appData);
    return true;
  }
  return false;
}

function getTodayTasks() {
  const today = new Date().toISOString().split('T')[0];
  return appData.tasks[today] || [];
}

function getActiveTasks() {
  return getTodayTasks().filter(t => t.status === 'active');
}

// ============ AI ГЕНЕРАЦИЯ БЛЮД ============

async function generateMealIdeas(mealType, ingredients, preferences) {
  if (!openai) {
    return '⚠️ AI не подключён. Добавьте OPENAI_API_KEY в .env файл для генерации идей блюд.';
  }

  const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';

  const prompt = `Ты — креативный кулинарный помощник. Предложи 3 разных сбалансированных варианта блюд на основе следующих параметров:

Тип приёма пищи: ${mealType}
Выбранные ингредиенты: ${ingredients.join(', ')}
${preferences ? `Дополнительные предпочтения: ${preferences}` : ''}

ВАЖНО: Не просто сваливай все ингредиенты в одно блюдо! Предложи 3 разных варианта, каждый из которых:
- Сбалансированный и вкусный
- Логично сочетает продукты между собой
- Может включать дополнительные базовые продукты (масло, соль, зелень, специи и т.д.) для полноценности

Ответь СТРОГО в формате:

🍽️ Вариант 1: **Название блюда**
Описание (1-2 предложения, что это и почему вкусно)
💡 Совет: один короткий совет

🍽️ Вариант 2: **Название блюда**
Описание (1-2 предложения, что это и почему вкусно)
💡 Совет: один короткий совет

🍽️ Вариант 3: **Название блюда**
Описание (1-2 предложения, что это и почему вкусно)
💡 Совет: один короткий совет

Отвечай на русском языке. Будь креативным!`;

  try {
    const completion = await openai.chat.completions.create({
      model: model,
      messages: [
        { role: 'system', content: 'Ты — креативный кулинарный помощник. Предлагаешь сбалансированные идеи блюд без подробных рецептов. Отвечаешь на русском языке. Всегда предлагаешь несколько вариантов.' },
        { role: 'user', content: prompt }
      ],
      max_tokens: 600,
      temperature: 0.9,
    });

    return completion.choices[0].message.content;
  } catch (error) {
    console.error('❌ Ошибка AI:');
    console.error('  Сообщение:', error.message);
    if (error.status) console.error('  Статус:', error.status);
    if (error.error) console.error('  Детали:', JSON.stringify(error.error));

    // Понятное сообщение пользователю
    if (error.status === 401) {
      return '⚠️ Неверный API ключ Cloudflare. Проверь OPENAI_API_KEY.';
    } else if (error.status === 404) {
      return '⚠️ Модель не найдена. Проверь OPENAI_MODEL и CLOUDFLARE_ACCOUNT_ID.';
    } else if (error.status === 403) {
      return '⚠️ Нет доступа. Проверь что Account ID правильный и у токена есть права на AI.';
    }
    return `⚠️ Ошибка AI: ${error.message || 'неизвестная ошибка'}. Попробуй позже.`;
  }
}

// ============ ОБРАБОТКА СООБЩЕНИЙ ============

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const text = msg.text;

  // Проверка доступа
  if (!ALLOWED_IDS.includes(userId)) {
    bot.sendMessage(chatId, '⛔ У вас нет доступа к этому боту.');
    return;
  }

  const userName = USERS[userId]?.name || msg.from.first_name;
  const state = getUserState(chatId);

  // === ГЛАВНОЕ МЕНЮ ===
  if (text === '/start') {
    setUserState(chatId, { menu: 'main' });
    bot.sendMessage(chatId,
      `🏠 *Главное меню*\\n\\nПривет, ${userName}! 👋\\n\\nВыбери действие:`,
      { parse_mode: 'Markdown', reply_markup: getMainMenu() }
    );
    return;
  }

  // === КНОПКА НАЗАД — универсальная обработка для возврата на предыдущую страницу ===
  if (text === '◀️ Назад') {
    // Из выбора конкретного задания → назад к категориям
    if (state.menu === 'tasks') {
      setUserState(chatId, { menu: 'categories' });
      bot.sendMessage(chatId,
        '📂 *Выбери категорию задания:*\\n\\nНажми на нужную категорию:',
        { parse_mode: 'Markdown', reply_markup: getCategoryKeyboard() }
      );
      return;
    }

    // Из категорий → назад в главное меню
    if (state.menu === 'categories') {
      setUserState(chatId, { menu: 'main' });
      bot.sendMessage(chatId,
        `🏠 *Главное меню*\\n\\nПривет, ${userName}! 👋\\n\\nВыбери действие:`,
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
      return;
    }

    // Из типа блюда → назад в главное меню
    if (state.menu === 'meal_type') {
      setUserState(chatId, { menu: 'main' });
      bot.sendMessage(chatId,
        `🏠 *Главное меню*\\n\\nПривет, ${userName}! 👋\\n\\nВыбери действие:`,
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
      return;
    }

    // Из групп ингредиентов → назад к типу блюда
    if (state.menu === 'ingredient_groups') {
      setUserState(chatId, { menu: 'meal_type' });
      bot.sendMessage(chatId,
        '🍳 *Что приготовить?*\\n\\nВыбери тип приёма пищи:',
        { parse_mode: 'Markdown', reply_markup: {
          keyboard: [['🌅 Завтрак', '☀️ Обед', '🌙 Ужин'], ['◀️ Назад']],
          resize_keyboard: true,
        }}
      );
      return;
    }

    // Из конкретных ингредиентов → назад к группам
    if (state.menu === 'ingredients') {
      setUserState(chatId, { ...state, menu: 'ingredient_groups', currentGroup: null });
      const selected = state.selectedIngredients || [];
      let msg = '🧺 *Выбранные ингредиенты:*\\n';
      if (selected.length > 0) {
        msg += selected.join(', ') + '\\n\\n';
      } else {
        msg += '_пока ничего не выбрано_\\n\\n';
      }
      msg += 'Выбери ещё группу или сгенерируй идею:';
      bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getIngredientGroupKeyboard() });
      return;
    }

    // Из отмены задания → назад в главное меню
    if (state.menu === 'cancel') {
      setUserState(chatId, { menu: 'main' });
      bot.sendMessage(chatId,
        `🏠 *Главное меню*\\n\\nПривет, ${userName}! 👋\\n\\nВыбери действие:`,
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
      return;
    }

    // Из статистики → назад в главное меню
    if (state.menu === 'stats' || state.menu === 'stats_achievements' || state.menu === 'stats_general') {
      setUserState(chatId, { menu: 'main' });
      bot.sendMessage(chatId,
        `🏠 *Главное меню*\\n\\nПривет, ${userName}! 👋\\n\\nВыбери действие:`,
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
      return;
    }

    // По умолчанию — в главное меню
    setUserState(chatId, { menu: 'main' });
    bot.sendMessage(chatId,
      `🏠 *Главное меню*\\n\\nПривет, ${userName}! 👋\\n\\nВыбери действие:`,
      { parse_mode: 'Markdown', reply_markup: getMainMenu() }
    );
    return;
  }

  // === РАСПРЕДЕЛИТЬ ЗАДАНИЕ ===
  if (text === '🎲 Распределить задание') {
    setUserState(chatId, { menu: 'categories' });
    bot.sendMessage(chatId,
      '📂 *Выбери категорию задания:*\\n\\nНажми на нужную категорию:',
      { parse_mode: 'Markdown', reply_markup: getCategoryKeyboard() }
    );
    return;
  }

  // Проверка выбора категории
  if (state.menu === 'categories' && TASK_CATEGORIES[text]) {
    setUserState(chatId, { menu: 'tasks', category: text });
    bot.sendMessage(chatId,
      `${TASK_CATEGORIES[text].icon} *${text}*\\n\\nВыбери конкретное задание:`,
      { parse_mode: 'Markdown', reply_markup: getTaskKeyboard(text) }
    );
    return;
  }

  // Выбор конкретного задания
  if (state.menu === 'tasks' && state.category) {
    const tasks = TASK_CATEGORIES[state.category].tasks;
    if (tasks.includes(text)) {
      const task = assignTask(text, state.category);
      setUserState(chatId, { menu: 'main' });

      // Записываем статистику
      recordTaskCompletion(userId, state.category);

      // Проверяем достижения
      const newAchievements = checkAchievements(userId);

      const statusEmoji = task.assignedTo == userId ? '👈 это ты!' : '👉 это не ты';
      let responseMsg = `🎲 *Задание распределено!*\\n\\n` +
        `📋 Задание: *${text}*\\n` +
        `📂 Категория: ${state.category}\\n` +
        `👤 Выполняет: *${task.assignedToName}* ${statusEmoji}\\n\\n` +
        `Удачи! 💪`;

      // Если есть новые достижения
      if (newAchievements.length > 0) {
        responseMsg += '\\n\\n🏆 *Новые достижения:*\\n';
        for (const achId of newAchievements) {
          const ach = ACHIEVEMENTS[achId];
          responseMsg += `${ach.icon} *${ach.name}* — ${ach.description}\\n`;
        }
      }

      bot.sendMessage(chatId, responseMsg,
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
      return;
    }
  }

  // === ТЕКУЩИЕ ЗАДАНИЯ ===
  if (text === '📋 Текущие задания') {
    const activeTasks = getActiveTasks();
    setUserState(chatId, { menu: 'main' });

    if (activeTasks.length === 0) {
      bot.sendMessage(chatId,
        '📋 *Текущие задания*\\n\\n✅ На сегодня заданий нет! Все свободны 🎉',
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
    } else {
      let msg = '📋 *Текущие задания на сегодня:*\\n\\n';
      activeTasks.forEach((task, idx) => {
        const isYou = task.assignedTo == userId;
        const marker = isYou ? ' 👈 ТЫ' : '';
        msg += `${idx + 1}. ${task.category}\\n   📝 ${task.task}\\n   👤 ${task.assignedToName}${marker}\\n\\n`;
      });
      bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getMainMenu() });
    }
    return;
  }

  // === ИСТОРИЯ ===
  if (text === '📜 История') {
    const today = new Date().toISOString().split('T')[0];
    const todayHistory = appData.history.filter(h => h.date === today);
    setUserState(chatId, { menu: 'main' });

    if (todayHistory.length === 0) {
      bot.sendMessage(chatId,
        '📜 *История*\\n\\nПока нет отменённых заданий за сегодня.',
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
    } else {
      let msg = '📜 *Отменённые задания за сегодня:*\\n\\n';
      todayHistory.forEach((task, idx) => {
        msg += `${idx + 1}. ~~${task.task}~~ (${task.assignedToName})\\n`;
      });
      bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getMainMenu() });
    }
    return;
  }

  // === ОТМЕНИТЬ ЗАДАНИЕ ===
  if (text === '❌ Отменить задание') {
    const activeTasks = getActiveTasks();
    if (activeTasks.length === 0) {
      bot.sendMessage(chatId,
        '✅ Нет активных заданий для отмены!',
        { reply_markup: getMainMenu() }
      );
      return;
    }

    setUserState(chatId, { menu: 'cancel' });
    let msg = '❌ *Какое задание отменить?*\\n\\nВыбери номер:\\n\\n';
    activeTasks.forEach((task, idx) => {
      const isYou = task.assignedTo == userId;
      const marker = isYou ? ' 👈 ТЫ' : '';
      msg += `${idx + 1}. ${task.task} (${task.assignedToName})${marker}\\n`;
    });
    msg += '\\nНапиши номер задания:';
    bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: getBackButton() });
    return;
  }

  // Обработка отмены по номеру
  if (state.menu === 'cancel') {
    const num = parseInt(text);
    if (!isNaN(num) && num > 0) {
      const activeTasks = getActiveTasks();
      if (num <= activeTasks.length) {
        // Находим индекс в общем массиве
        const today = new Date().toISOString().split('T')[0];
        const allToday = appData.tasks[today] || [];
        const taskToCancel = activeTasks[num - 1];
        const realIndex = allToday.findIndex(t =>
          t.task === taskToCancel.task && t.assignedTo === taskToCancel.assignedTo && t.status === 'active'
        );

        if (realIndex !== -1) {
          cancelTask(realIndex);
          recordTaskCancellation(userId);
          setUserState(chatId, { menu: 'main' });
          bot.sendMessage(chatId,
            `✅ Задание "*${taskToCancel.task}*" отменено!`,
            { parse_mode: 'Markdown', reply_markup: getMainMenu() }
          );
          return;
        }
      }
    }
    bot.sendMessage(chatId, '❌ Неверный номер. Попробуй ещё раз или нажми "Назад".');
    return;
  }

  // === СТАТИСТИКА ===
  if (text === '📊 Статистика') {
    setUserState(chatId, { menu: 'stats' });
    bot.sendMessage(chatId,
      '📊 *Статистика*\\n\\nВыбери раздел:',
      { parse_mode: 'Markdown', reply_markup: getStatsKeyboard() }
    );
    return;
  }

  // Достижения
  if (text === '🏆 Достижения' && (state.menu === 'stats' || state.menu === 'stats_general')) {
    setUserState(chatId, { menu: 'stats_achievements' });

    const userAchievements = appData.achievements[userId] || [];
    const totalAchievements = Object.keys(ACHIEVEMENTS).length;
    const unlocked = userAchievements.length;

    let msg = `🏆 *Достижения*\\n\\n`;
    msg += `Прогресс: ${unlocked}/${totalAchievements}\\n`;
    msg += `${'█'.repeat(Math.round(unlocked / totalAchievements * 10))}${'░'.repeat(10 - Math.round(unlocked / totalAchievements * 10))} ${Math.round(unlocked / totalAchievements * 100)}%\\n\\n`;

    if (unlocked > 0) {
      msg += `✨ *Полученные:*\\n`;
      for (const achId of userAchievements) {
        const ach = ACHIEVEMENTS[achId];
        if (ach) {
          msg += `  ${ach.icon} *${ach.name}*\\n     _${ach.description}_\\n\\n`;
        }
      }
    }

    // Показываем заблокированные
    const locked = Object.entries(ACHIEVEMENTS).filter(([id]) => !userAchievements.includes(id));
    if (locked.length > 0) {
      msg += `\\n🔒 *Ещё не получены:*\\n`;
      for (const [id, ach] of locked) {
        msg += `  🔒 *${ach.name}*\\n     _${ach.description}_\\n\\n`;
      }
    }

    bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: {
      keyboard: [['◀️ Назад']],
      resize_keyboard: true,
    }});
    return;
  }

  // Общая статистика
  if (text === '📈 Общая статистика' && (state.menu === 'stats' || state.menu === 'stats_achievements')) {
    setUserState(chatId, { menu: 'stats_general' });

    const stats = appData.stats;
    const totalTasks = getTotalTasks(stats);
    const totalMeals = getTotalMeals(stats);
    const totalCancelled = Object.values(stats.tasksCancelled || {}).reduce((a, b) => a + b, 0);

    // Статистика по пользователям
    let msg = `📈 *Общая статистика*\\n\\n`;
    msg += `🎲 Заданий распределено: *${totalTasks}*\\n`;
    msg += `🍳 Идей блюд сгенерировано: *${totalMeals}*\\n`;
    msg += `❌ Заданий отменено: *${totalCancelled}*\\n`;

    if (stats.firstTaskDate) {
      const days = getDaysSinceStart(stats);
      msg += `📅 Дней вместе: *${days}*\\n`;
    }

    // По каждому пользователю
    msg += `\\n👥 *По пользователям:*\\n`;
    for (const user of Object.values(USERS)) {
      const userTasks = (stats.tasksCompleted || {})[user.id] || 0;
      const userMeals = (stats.mealsGenerated || {})[user.id] || 0;
      const userCancelled = (stats.tasksCancelled || {})[user.id] || 0;
      msg += `\\n  👤 *${user.name}:*\\n`;
      msg += `    🎲 Заданий: ${userTasks}\\n`;
      msg += `    🍳 Блюд: ${userMeals}\\n`;
      msg += `    ❌ Отменено: ${userCancelled}\\n`;
    }

    bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: {
      keyboard: [['◀️ Назад']],
      resize_keyboard: true,
    }});
    return;
  }

  // === ЧТО ПРИГОТОВИТЬ? ===
  if (text === '🍳 Что приготовить?') {
    setUserState(chatId, { menu: 'meal_type' });
    bot.sendMessage(chatId,
      '🍳 *Что приготовить?*\\n\\nВыбери тип приёма пищи:',
      { parse_mode: 'Markdown', reply_markup: {
        keyboard: [['🌅 Завтрак', '☀️ Обед', '🌙 Ужин'], ['◀️ Назад']],
        resize_keyboard: true,
      }}
    );
    return;
  }

  // Выбор типа блюда
  if (state.menu === 'meal_type' && MEAL_TYPES.includes(text)) {
    setUserState(chatId, { menu: 'ingredient_groups', mealType: text, selectedIngredients: [] });
    bot.sendMessage(chatId,
      `${text}\\n\\nТеперь выбери группы ингредиентов, которые хочешь использовать:`,
      { parse_mode: 'Markdown', reply_markup: getIngredientGroupKeyboard() }
    );
    return;
  }

  // Выбор группы ингредиентов
  if (state.menu === 'ingredient_groups' && INGREDIENTS[text]) {
    setUserState(chatId, {
      ...state,
      menu: 'ingredients',
      currentGroup: text
    });
    bot.sendMessage(chatId,
      `${text}\\n\\nВыбери конкретные ингредиенты (можно несколько):`,
      { parse_mode: 'Markdown', reply_markup: getIngredientKeyboard(text) }
    );
    return;
  }

  // Выбор конкретных ингредиентов
  if (state.menu === 'ingredients' && state.currentGroup) {
    const items = INGREDIENTS[state.currentGroup];

    if (items.includes(text)) {
      const selected = state.selectedIngredients || [];
      if (!selected.includes(text)) {
        selected.push(text);
      }
      setUserState(chatId, { ...state, selectedIngredients: selected });
      bot.sendMessage(chatId,
        `✅ Добавлено: *${text}*\\n\\nВыбрано: ${selected.join(', ')}\\n\\nПродолжай выбирать или нажми "Готово — сгенерировать":`,
        { parse_mode: 'Markdown', reply_markup: getIngredientKeyboard(state.currentGroup) }
      );
      return;
    }

    if (text === '✅ Готово — сгенерировать') {
      const selected = state.selectedIngredients || [];
      if (selected.length === 0) {
        bot.sendMessage(chatId, '⚠️ Выбери хотя бы один ингредиент!');
        return;
      }

      // Генерируем идеи блюд
      bot.sendMessage(chatId, '🤖 Генерирую идеи блюд...');

      const ideas = await generateMealIdeas(state.mealType, selected);

      // Записываем статистику
      recordMealGeneration(userId);

      // Проверяем достижения
      const newAchievements = checkAchievements(userId);

      setUserState(chatId, { menu: 'main' });

      let responseMsg = `🍳 *Идеи блюд для ${state.mealType}:*\\n\\n${ideas}\\n\\n_Ингредиенты: ${selected.join(', ')}_`;

      if (newAchievements.length > 0) {
        responseMsg += '\\n\\n🏆 *Новые достижения:*\\n';
        for (const achId of newAchievements) {
          const ach = ACHIEVEMENTS[achId];
          responseMsg += `${ach.icon} *${ach.name}* — ${ach.description}\\n`;
        }
      }

      bot.sendMessage(chatId, responseMsg,
        { parse_mode: 'Markdown', reply_markup: getMainMenu() }
      );
      return;
    }
  }

  // === Генерация из групп ингредиентов ===
  if (state.menu === 'ingredient_groups' && text === '✅ Сгенерировать идею') {
    const selected = state.selectedIngredients || [];
    if (selected.length === 0) {
      bot.sendMessage(chatId, '⚠️ Выбери хотя бы один ингредиент! Нажми на группу и выбери продукты.');
      return;
    }

    bot.sendMessage(chatId, '🤖 Генерирую идеи блюд...');
    const ideas = await generateMealIdeas(state.mealType, selected);

    // Записываем статистику
    recordMealGeneration(userId);

    // Проверяем достижения
    const newAchievements = checkAchievements(userId);

    setUserState(chatId, { menu: 'main' });

    let responseMsg = `🍳 *Идеи блюд для ${state.mealType}:*\\n\\n${ideas}\\n\\n_Ингредиенты: ${selected.join(', ')}_`;

    if (newAchievements.length > 0) {
      responseMsg += '\\n\\n🏆 *Новые достижения:*\\n';
      for (const achId of newAchievements) {
        const ach = ACHIEVEMENTS[achId];
        responseMsg += `${ach.icon} *${ach.name}* — ${ach.description}\\n`;
      }
    }

    bot.sendMessage(chatId, responseMsg,
      { parse_mode: 'Markdown', reply_markup: getMainMenu() }
    );
    return;
  }

  // === ДЕФОЛТ ===
  // Если ничего не подошло — возвращаем в главное меню
  setUserState(chatId, { menu: 'main' });
  bot.sendMessage(chatId,
    '🤔 Не понял команду. Вот главное меню:',
    { reply_markup: getMainMenu() }
  );
});

// ============ ЗАПУСК ============

console.log('🤖 Бот запущен!');
console.log('👥 Пользователи:', Object.values(USERS).map(u => u.name).join(', '));

bot.on('polling_error', (err) => {
  console.error('Ошибка polling:', err.message);
});
