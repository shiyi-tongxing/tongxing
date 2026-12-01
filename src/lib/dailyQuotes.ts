/**
 * 每日甜蜜语录：情侣间的甜话 + 微暧昧俏皮话（健康尺度，双关挑逗，不露骨）。
 * 纯本地无需建表：按日期确定性地选一条，两端同一天看到同一条；支持「换一条」。
 */

export interface Quote {
  text: string;
  tag: '甜' | '撩';
}

const QUOTES: Quote[] = [
  { text: '今天也在偷偷想你，被发现了也不否认。', tag: '甜' },
  { text: '你是我所有「下次」里，最想实现的那个。', tag: '甜' },
  { text: '别人都在看风景，我只在看你。', tag: '甜' },
  { text: '想把今天的晚风打包寄给你，再附一个我。', tag: '甜' },
  { text: '和你待在一起，连发呆都变得很甜。', tag: '甜' },
  { text: '世界很大，但我的所有路线终点都是你。', tag: '甜' },
  { text: '你一出现，天气预报就失效了——我心里全是晴天。', tag: '甜' },
  { text: '喜欢你这件事，我从来没打算保密。', tag: '甜' },
  { text: '今晚早点睡？……可我还想多抱你一会儿。', tag: '撩' },
  { text: '你再看着我，我就真的亲下去了。', tag: '撩' },
  { text: '我今晚的梦里，主角名单已经内定是你了。', tag: '撩' },
  { text: '别动，你就待在我身边，哪也别去。', tag: '撩' },
  { text: '有些话只能凑到你耳边说——我想你了。', tag: '撩' },
  { text: '你今天好不好看？答案：犯了规的好看。', tag: '撩' },
  { text: '对我温柔一点，我会得寸进尺的。', tag: '撩' },
  { text: '你是我关掉手机后，脑子里还亮着的那盏灯。', tag: '甜' },
  { text: '谢谢你把普通日子，过成了我想收藏的样子。', tag: '甜' },
  { text: '有你在，连排队都像在约会。', tag: '甜' },
  { text: '我的专属语音 assistant，只回答一个问题：你想我了吗？', tag: '撩' },
  { text: '再靠近一点点，我的心跳就要举报你了。', tag: '撩' },
  { text: '你今天有没有乖乖想我？没有的话，我亲自来提醒。', tag: '撩' },
  { text: '我把「我爱你」藏进了每一句废话里，你听懂了吗。', tag: '甜' },
  { text: '玫瑰花很红，晚霞很美，而我词穷到只会说爱你。', tag: '甜' },
  { text: '你是我手机里，永远置顶的那个人。', tag: '甜' },
  { text: '今晚的月色一般，因为你没在我旁边。', tag: '甜' },
  { text: '要不要和我私奔？行李我收好了，只装了你。', tag: '撩' },
  { text: '你一撒娇，我就没原则了——再来一次？', tag: '撩' },
  { text: '我想和你做一件很浪漫的事：把余生都给你。', tag: '甜' },
  { text: '给你三个选择：爱我、很爱我、超级爱我。', tag: '撩' },
  { text: '检测到你在想我，已自动回复：我也在想你。', tag: '撩' },
  { text: '你不用多好，我喜欢就行；你也别太好，怕被抢走。', tag: '甜' },
  { text: '遇见你之后，我所有珍藏里最宝贝的，是你。', tag: '甜' },
  { text: '今天也是对你好一点的一天，超额完成。', tag: '甜' },
  { text: '亲亲已经打包，见面的请查收。', tag: '撩' },
  { text: '你是我戒不掉的习惯，也是最甜的瘾。', tag: '撩' },
  { text: '想把这句话说给你听一整年：我一直在。', tag: '甜' },
];

/** 日期字符串（本地时区）→ 稳定索引，保证两端同一天拿到同一句 */
function dayIndex(date: Date): number {
  const key = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h % QUOTES.length;
}

/** 每日推荐：按今天日期确定一条 */
export function getDailyQuote(date: Date = new Date()): Quote {
  return QUOTES[dayIndex(date)];
}

/** 换一条：随机取一条（尽量避开当前这条） */
export function getRandomQuote(current?: string): Quote {
  if (QUOTES.length <= 1) return QUOTES[0];
  let q = QUOTES[Math.floor(Math.random() * QUOTES.length)];
  let guard = 0;
  while (current && q.text === current && guard++ < 10) {
    q = QUOTES[Math.floor(Math.random() * QUOTES.length)];
  }
  return q;
}
