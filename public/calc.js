// حساب الفاتورة، يستخدمه الخادم والمتصفح معاً. كل المبالغ والكميات والنسب بأجزاء الألف (16% = 16000).

/** يقرّب إلى جزء من مئة من العملة ليكون المبلغ قابلاً للدفع. */
export const cash = (v) => Math.round(v / 10) * 10;

export const lineAmount = (qty, price) => (qty % 1000 === 0 ? (qty / 1000) * price : cash((qty * price) / 1000));

/** نصيب جزء من الكمية من مبلغ البند؛ إرجاع الكمية كلها يعطي المبلغ كاملاً. */
export function share(total, part, qty) {
  const v = (total * part) / qty;
  return part === qty ? total : Number.isInteger(v) ? v : Math.min(total, cash(v));
}

/**
 * يوزّع مبلغاً على بنود بنسبة أوزانها بأجزاء من مئة، ومجموع الأنصبة يساوي المبلغ تماماً.
 * caps: حد أعلى لكل بند (يجب أن يكفي مجموعها للمبلغ).
 */
function allocate(amount, weights, caps) {
  const sum = weights.reduce((a, w) => a + w, 0);
  let run = 0, given = 0, room = caps ? caps.reduce((a, c) => a + c, 0) : Infinity;
  return weights.map((w, i) => {
    run += w;
    let upTo = !sum ? 0 : i === weights.length - 1 ? amount : Math.min(amount, cash(amount * (run / sum)));
    if (caps) { room -= caps[i]; upTo = Math.max(Math.min(upTo, given + caps[i]), amount - room); }
    upTo = Math.max(upTo, given);
    const part = upTo - given;
    given = upTo;
    return part;
  });
}

/**
 * lines: [{ qty, price, rate, rate2 }]، والنسبتان لضريبتين منفصلتين (الولاية والبلدية)
 * discount: { type: 'percent'|'amount', value } أو null
 * inclusive: هل الأسعار شاملة الضريبة.
 * الخصم يُوزّع على البنود بنسبة قيمتها، ثم تُحسب كل ضريبة وتُقرّب مرة واحدة على مستوى الفاتورة.
 * tax في الناتج هو مجموع الضريبتين، و tax2 هو جزء الثانية منه.
 */
export function invoice(lines, discount, inclusive) {
  const grosses = lines.map((l) => lineAmount(l.qty, l.price));
  const gross = grosses.reduce((a, g) => a + g, 0);
  const off = !discount ? 0 : Math.min(gross, discount.type === 'percent' ? cash((gross * discount.value) / 1e5) : discount.value);
  const offs = allocate(off, grosses, grosses);
  const nets = grosses.map((g, i) => g - offs[i]);
  const taxOf = (key) => {
    const exact = lines.map((l, i) => (nets[i] * l[key]) / (inclusive ? 1e5 + l.rate + l.rate2 : 1e5));
    // نزيل أثر الكسور الثنائية قبل التقريب كي يُقرّب نصف السنت إلى أعلى دائماً
    const due = cash(Math.round(exact.reduce((a, x) => a + x, 0) * 1000) / 1000);
    return [due, allocate(due, exact)];
  };
  const [a, as] = taxOf('rate'), [b, bs] = taxOf('rate2');
  const rows = grosses.map((g, i) => ({ gross: g, discount: offs[i], tax: as[i] + bs[i], tax2: bs[i], amount: nets[i] + (inclusive ? 0 : as[i] + bs[i]) }));
  return { gross, discount: off, tax: a + b, tax2: b, total: gross - off + (inclusive ? 0 : a + b), rows };
}
