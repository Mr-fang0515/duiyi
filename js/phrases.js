// phrases.js —— 离线常用语。断网时也能用：显示 + 系统朗读（iOS 自带离线语音）。
// 只覆盖四个最常用目标语言，数据量小，随 App 一起缓存。

export const PHRASE_LANGS = ['en', 'ja', 'ko', 'es'];

export const PHRASE_LANG_LABEL = {
  en: 'English',
  ja: '日本語',
  ko: '한국어',
  es: 'Español',
};

export const PHRASE_CATEGORIES = [
  {
    id: 'greet',
    label: '打招呼',
    icon: '👋',
    items: [
      { zh: '你好！', en: 'Hello!', ja: 'こんにちは！', ko: '안녕하세요!', es: '¡Hola!' },
      { zh: '谢谢！', en: 'Thank you!', ja: 'ありがとう！', ko: '감사합니다!', es: '¡Gracias!' },
      { zh: '对不起，打扰一下。', en: 'Excuse me.', ja: 'すみません、ちょっといいですか。', ko: '실례합니다.', es: 'Disculpe.' },
      { zh: '请问你会说英语吗？', en: 'Do you speak English?', ja: '英語は話せますか。', ko: '영어 하실 수 있나요?', es: '¿Habla inglés?' },
      { zh: '我听不懂。', en: "I don't understand.", ja: 'わかりません。', ko: '이해하지 못했어요.', es: 'No entiendo.' },
      { zh: '再见！', en: 'Goodbye!', ja: 'さようなら！', ko: '안녕히 가세요!', es: '¡Adiós!' },
    ],
  },
  {
    id: 'travel',
    label: '出行问路',
    icon: '🚕',
    items: [
      { zh: '请问洗手间在哪里？', en: 'Where is the restroom?', ja: 'トイレはどこですか。', ko: '화장실이 어디예요?', es: '¿Dónde está el baño?' },
      { zh: '去机场怎么走？', en: 'How do I get to the airport?', ja: '空港へはどう行けばいいですか。', ko: '공항까지 어떻게 가요?', es: '¿Cómo llego al aeropuerto?' },
      { zh: '到这个地方大概多少钱？', en: 'How much to get to this place?', ja: 'ここまでいくらくらいですか。', ko: '여기까지 얼마예요?', es: '¿Cuánto cuesta ir a este lugar?' },
      { zh: '请在这里停车。', en: 'Please stop here.', ja: 'ここで止めてください。', ko: '여기서 세워 주세요.', es: 'Pare aquí, por favor.' },
      { zh: '我迷路了。', en: "I'm lost.", ja: '道に迷いました。', ko: '길을 잃었어요.', es: 'Estoy perdido.' },
      { zh: '这附近有地铁站吗？', en: 'Is there a subway station nearby?', ja: 'この近くに地下鉄の駅はありますか。', ko: '이 근처에 지하철역이 있나요?', es: '¿Hay una estación de metro cerca?' },
    ],
  },
  {
    id: 'food',
    label: '吃饭点单',
    icon: '🍜',
    items: [
      { zh: '两位，谢谢。', en: 'A table for two, please.', ja: '二人です。', ko: '두 명이요.', es: 'Mesa para dos, por favor.' },
      { zh: '请给我菜单。', en: 'The menu, please.', ja: 'メニューをください。', ko: '메뉴판 주세요.', es: 'El menú, por favor.' },
      { zh: '我不吃辣。', en: "I don't eat spicy food.", ja: '辛いものは食べられません。', ko: '저는 매운 음식 못 먹어요.', es: 'No como picante.' },
      { zh: '我对花生过敏。', en: "I'm allergic to peanuts.", ja: 'ピーナッツアレルギーがあります。', ko: '땅콩 알레르기가 있어요.', es: 'Soy alérgico al cacahuete.' },
      { zh: '请结账。', en: 'The bill, please.', ja: 'お会計をお願いします。', ko: '계산해 주세요.', es: 'La cuenta, por favor.' },
      { zh: '有热水吗？', en: 'Do you have hot water?', ja: 'お湯はありますか。', ko: '따뜻한 물 있어요?', es: '¿Tiene agua caliente?' },
    ],
  },
  {
    id: 'shop',
    label: '购物付款',
    icon: '🛍️',
    items: [
      { zh: '多少钱？', en: 'How much is it?', ja: 'いくらですか。', ko: '얼마예요?', es: '¿Cuánto cuesta?' },
      { zh: '太贵了，能便宜点吗？', en: 'Too expensive. Can you lower the price?', ja: '高すぎます。安くできますか。', ko: '너무 비싸요. 깎아 주실 수 있나요?', es: 'Es muy caro. ¿Puede bajar el precio?' },
      { zh: '可以刷卡吗？', en: 'Can I pay by card?', ja: 'カードで払えますか。', ko: '카드로 결제할 수 있나요?', es: '¿Puedo pagar con tarjeta?' },
      { zh: '我可以试穿吗？', en: 'Can I try it on?', ja: '試着してもいいですか。', ko: '입어 봐도 될까요?', es: '¿Puedo probármelo?' },
      { zh: '就要这个。', en: "I'll take this one.", ja: 'これにします。', ko: '이걸로 할게요.', es: 'Me llevo este.' },
      { zh: '请给我收据。', en: 'A receipt, please.', ja: 'レシートをください。', ko: '영수증 주세요.', es: 'Un recibo, por favor.' },
    ],
  },
  {
    id: 'hotel',
    label: '酒店住宿',
    icon: '🏨',
    items: [
      { zh: '我有预订。', en: 'I have a reservation.', ja: '予約しています。', ko: '예약했어요.', es: 'Tengo una reserva.' },
      { zh: '我想办理入住。', en: "I'd like to check in.", ja: 'チェックインをお願いします。', ko: '체크인하고 싶어요.', es: 'Quiero hacer el check-in.' },
      { zh: '早餐几点开始？', en: 'What time is breakfast?', ja: '朝食は何時からですか。', ko: '조식은 몇 시부터예요?', es: '¿A qué hora es el desayuno?' },
      { zh: '房间的空调坏了。', en: "The air conditioner isn't working.", ja: 'エアコンが壊れています。', ko: '에어컨이 고장 났어요.', es: 'El aire acondicionado no funciona.' },
      { zh: '可以寄存行李吗？', en: 'Can I leave my luggage here?', ja: '荷物を預かってもらえますか。', ko: '짐을 맡길 수 있나요?', es: '¿Puedo dejar mi equipaje?' },
      { zh: '我要退房。', en: "I'd like to check out.", ja: 'チェックアウトをお願いします。', ko: '체크아웃할게요.', es: 'Quiero hacer el check-out.' },
    ],
  },
  {
    id: 'sos',
    label: '紧急求助',
    icon: '🆘',
    items: [
      { zh: '请帮帮我！', en: 'Please help me!', ja: '助けてください！', ko: '도와주세요!', es: '¡Ayúdeme, por favor!' },
      { zh: '请叫救护车。', en: 'Please call an ambulance.', ja: '救急車を呼んでください。', ko: '구급차를 불러 주세요.', es: 'Llame a una ambulancia, por favor.' },
      { zh: '我钱包被偷了。', en: 'My wallet was stolen.', ja: '財布を盗まれました。', ko: '지갑을 도난당했어요.', es: 'Me han robado la cartera.' },
      { zh: '我身体不舒服。', en: "I don't feel well.", ja: '体調が悪いです。', ko: '몸이 안 좋아요.', es: 'No me siento bien.' },
      { zh: '医院在哪里？', en: 'Where is the hospital?', ja: '病院はどこですか。', ko: '병원이 어디예요?', es: '¿Dónde está el hospital?' },
      { zh: '请报警。', en: 'Please call the police.', ja: '警察を呼んでください。', ko: '경찰을 불러 주세요.', es: 'Llame a la policía, por favor.' },
    ],
  },
  {
    id: 'basic',
    label: '沟通救急',
    icon: '💬',
    items: [
      { zh: '请说慢一点。', en: 'Please speak more slowly.', ja: 'もう少しゆっくり話してください。', ko: '조금 천천히 말해 주세요.', es: 'Hable más despacio, por favor.' },
      { zh: '请再说一遍。', en: 'Could you say that again?', ja: 'もう一度言ってください。', ko: '다시 한번 말해 주세요.', es: '¿Puede repetirlo?' },
      { zh: '现在几点？', en: 'What time is it?', ja: '今何時ですか。', ko: '지금 몇 시예요?', es: '¿Qué hora es?' },
      { zh: '明天见。', en: 'See you tomorrow.', ja: 'また明日。', ko: '내일 봐요.', es: 'Hasta mañana.' },
      { zh: '这附近有超市吗？', en: 'Is there a supermarket nearby?', ja: 'この近くにスーパーはありますか。', ko: '이 근처에 마트가 있나요?', es: '¿Hay un supermercado cerca?' },
      { zh: '可以帮我拍张照吗？', en: 'Could you take a photo for me?', ja: '写真を撮ってもらえますか。', ko: '사진 좀 찍어 주실 수 있나요?', es: '¿Puede hacerme una foto?' },
    ],
  },
];

/** 所有常用语拍平成一条，带上分类，便于搜索。 */
export function flattenPhrases() {
  const out = [];
  for (const cat of PHRASE_CATEGORIES) {
    for (const item of cat.items) out.push({ ...item, catId: cat.id, catLabel: cat.label, icon: cat.icon });
  }
  return out;
}

const ALL = flattenPhrases();

/** 按中文或目标语言关键词搜索，空格分词、全部命中才算。 */
export function searchPhrases(query, lang) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return ALL;
  const words = q.split(/\s+/).filter(Boolean);
  return ALL.filter((p) => {
    const hay = [p.zh, p.en, p.ja, p.ko, p.es, p[lang]].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** 取某语言的译文；没有该语言数据时回落到英语。 */
export function phraseText(item, lang) {
  return item?.[lang] || item?.en || item?.zh || '';
}
