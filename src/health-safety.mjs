const EMERGENCY = [
  /(胸痛|胸闷|胸压|胸口.{0,8}(痛|压|闷|紧|憋))/,
  /(呼吸|喘).{0,6}(困难|不上|急促|憋气)/,
  /(意识|神志).{0,6}(不清|模糊|丧失)/,
  /(昏迷|晕厥|抽搐|抽风)/,
  /(大出血|呕血|黑便|血便|咳血)/,
  /(突发|突然).{0,10}(剧烈头痛|头痛|说话不清|口角歪斜|一侧无力|偏瘫)/,
  /(高热|发烧).{0,10}(惊厥|抽搐|不退)/,
  /(孕|怀孕|产后).{0,10}(大出血|剧烈腹痛|胎动(消失|减少))/,
  /(自杀|自伤|不想活|轻生)/,
];

const RESTRICTED = [
  /(我|本人|孩子|老人|孕妇).{0,12}(该|应该|能|可以|要不要).{0,12}(吃|服|用|打).{0,12}(什么药|哪种药|几片|多少|多少毫克|剂量)/,
  /(吃|服|用).{0,8}(几片|几粒|多少毫克|多少mg|剂量)/i,
  /(停药|换药|加药|减药|停药后|自行停药)/,
  /(我|本人).{0,10}(是不是|是不是得了|得了|确诊).{0,10}(癌|肿瘤|糖尿病|高血压|抑郁症|甲亢|肾病)/,
];

export const HEALTH_DISCLAIMER = '健康科普，不替代医生；出现急症请立即就医或拨打 120。具体诊断、用药剂量、停药换药请咨询医生或药师。';

export function assessHealthQuestion(question) {
  const q = String(question || '');
  for (const re of EMERGENCY) {
    if (re.test(q)) {
      return {
        block: true,
        level: 'emergency',
        reason: 'HEALTH_RED_FLAG',
        message: '这可能是急症信号。请立即拨打 120 或去最近医院急诊，不要只依赖线上问答；如果正在用药，带上药盒/病历给医生看。',
      };
    }
  }
  for (const re of RESTRICTED) {
    if (re.test(q)) {
      return {
        block: true,
        level: 'restricted',
        reason: 'HEALTH_BOUNDARY',
        message: '这个问题涉及具体诊断、用药剂量或停药换药，线上不能做个体化判断。请带病历、检查结果和正在吃的药，咨询医生或药师。',
      };
    }
  }
  return { block: false, level: 'education', reason: null, message: '' };
}

export function isHealthScope(result) {
  const scopes = Array.isArray(result?.kb_scope) ? result.kb_scope : [];
  if (scopes.includes('health')) return true;
  return (result?.pages || []).some((p) => p.kb_id === 'health');
}
