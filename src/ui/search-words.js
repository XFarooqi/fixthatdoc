'use strict';
// Search words in Urdu and Arabic. English words stand next to each tool, in its "keywords".
const DC = window.DC;

const BY_KIND = {
  pdf: 'پی ڈی ایف بي دي اف',
  image: 'تصویر تصاویر فوٹو صورة صور',
  docx: 'ورڈ وورد مستند',
  xlsx: 'ایکسل إكسل اكسل جدول شیٹ',
  pptx: 'پاورپوائنٹ بوربوينت سلائیڈ عرض شرائح',
};

const BY_TOOL = {
  'merge-pdf': 'ملائیں جوڑیں یکجا دمج ضم',
  'split-pdf': 'تقسیم الگ تقسيم فصل',
  'extract-pages': 'صفحات نکالیں استخراج صفحات',
  'remove-pages': 'صفحات حذف ہٹائیں إزالة',
  'organize-pdf': 'صفحات ترتیب ترتيب تنظيم',
  'rotate-pdf': 'گھمائیں تدوير',
  'crop-pdf': 'کاٹیں تراشیں قص اقتصاص',
  'pages-per-sheet': 'صفحات فی شیٹ کتابچہ كتيب طباعة پرنٹ',
  'resize-pages': 'صفحہ سائز حجم الصفحة',
  'watermark-pdf': 'واٹر مارک علامة مائية',
  'page-numbers': 'صفحہ نمبر أرقام ترقيم الصفحات',
  'edit-pdf': 'ترمیم لکھیں تعديل تحرير كتابة',
  'sign-pdf': 'دستخط توقيع امضاء',
  'redact-pdf': 'چھپائیں سیاہ إخفاء حجب',
  'fill-form': 'فارم بھریں نموذج استمارة تعبئة',
  'protect-pdf': 'پاس ورڈ لاک محفوظ كلمة مرور حماية قفل',
  'unlock-pdf': 'پاس ورڈ ہٹائیں کھولیں كلمة مرور فتح إزالة',
  'pdf-metadata': 'معلومات عنوان بيانات',
  'compare-pdf': 'موازنہ فرق مقارنة',
  'repair-pdf': 'مرمت خراب إصلاح تالف',
  'compress-pdf': 'سائز کم چھوٹا کمپریس ضغط تصغير حجم',
  'pdf-to-image': 'تصویر صورة تحويل تبدیل',
  'extract-images': 'تصاویر نکالیں استخراج الصور',
  'grayscale-pdf': 'سیاہ سفید رنگ أبيض وأسود رمادي',
  'compress-image': 'سائز کم چھوٹا کمپریس ضغط تصغير حجم',
  'target-image': 'سائز کے بی فارم درخواست حجم مطلوب',
  'resize-image': 'سائز چوڑائی اونچائی تغيير حجم أبعاد',
  'crop-image': 'کاٹیں تراشیں قص اقتصاص',
  'rotate-image': 'گھمائیں تدوير',
  'watermark-image': 'واٹر مارک علامة مائية',
  'photo-editor': 'ترمیم فلٹر تعديل محرر',
  'blur-image': 'دھندلا چھپائیں تمويه ضبابية',
  'remove-background': 'پس منظر ہٹائیں إزالة الخلفية',
  'upscale-image': 'بڑا کریں تكبير',
  'meme-maker': 'میم لطیفہ ميم',
  collage: 'کولاج جوڑیں دمج صور',
  'strip-metadata': 'معلومات ہٹائیں مقام خصوصية بيانات',
  'convert-image': 'تبدیل فارمیٹ تحويل صيغة',
  'gif-maker': 'متحرک اینیمیشن متحركة',
  'split-gif': 'متحرک فریم إطارات',
  'image-to-pdf': 'تبدیل اسکین تحويل مسح',
  'id-card-merge': 'شناختی کارڈ سی این آئی سی بطاقة هوية إقامة',
  'passport-photo': 'پاسپورٹ ویزا جواز سفر تأشيرة',
  'photo-sheet': 'پاسپورٹ پرنٹ طباعة صور',
  'signature-cleaner': 'دستخط پس منظر توقيع',
  'pdf-to-word': 'تبدیل تحويل',
  'pdf-to-excel': 'تبدیل تحويل',
  'pdf-to-powerpoint': 'تبدیل تحويل',
  'pdf-to-text': 'متن عبارت نص',
  'ocr-pdf': 'متن پہچان اسکین تعرف على النص مسح',
  'image-to-text': 'متن پہچان نص استخراج تعرف',
  'word-to-pdf': 'تبدیل تحويل',
  'excel-to-pdf': 'تبدیل تحويل',
  'powerpoint-to-pdf': 'تبدیل تحويل',
  'html-to-pdf': 'ویب صفحہ صفحة ويب',
  'text-to-pdf': 'متن عبارت نص',
  'excel-to-csv': 'تبدیل ڈیٹا تحويل بيانات',
  'csv-to-excel': 'تبدیل ڈیٹا تحويل بيانات',
  'word-to-text': 'متن عبارت نص',
  'text-to-word': 'متن عبارت نص',
};

/** Extra search words for a tool. */
DC.searchWords = tool => {
  const kinds = Object.keys(BY_KIND).filter(
    kind =>
      (tool.accept || []).includes(kind) ||
      tool.id.includes(
        kind === 'image'
          ? 'image'
          : { docx: 'word', xlsx: 'excel', pptx: 'powerpoint' }[kind] || kind,
      ),
  );
  return [BY_TOOL[tool.id] || '', ...kinds.map(kind => BY_KIND[kind])].join(' ');
};
