// Hint-specific thinking controls. The upstream shared implementation is left unchanged.
import { thinkingOptions as sharedThinkingOptions } from './api-thinking.js';

const defaultOption = () => ({ id: 'default', name: '模型默认', parameters: {} });
const effortOptions = entries => [defaultOption(), ...entries.map(([id, name]) => ({
  id, name, parameters: { reasoning_effort: id }
}))];
const genericEfforts = [['none', '关闭'], ['minimal', '最低'], ['low', '低'], ['medium', '中'], ['high', '高'], ['xhigh', '很高'], ['max', '最大']];

// Keep an existing generic choice until the user deliberately changes it.
function modelEffortOptions(settings, entries) {
  const options = [defaultOption(), ...entries.map(([value, name]) => ({
    id: `effort:${value}`, name, parameters: { reasoning_effort: value }
  }))];
  const saved = genericEfforts.find(([value]) => settings.thinkingMode === `effort:${value}`);
  if (saved && !options.some(option => option.id === settings.thinkingMode)) {
    options.push({ id: settings.thinkingMode, name: `已保存：通用${saved[1]}（请按模型确认）`, parameters: { reasoning_effort: saved[0] } });
  }
  return options;
}

export function thinkingOptions(settings = {}) {
  let host = '';
  try { host = new URL(settings.apiBaseUrl).hostname; } catch { /* The address may still be edited. */ }
  const model = String(settings.model || '').trim().toLowerCase();

  // These model modes describe when the model thinks, not separate thinking budgets.
  if (/^(?:nex-agi\/)?nex-n2\.5-(?:mini|pro|max)(?::[^/]+)?$/u.test(model)) {
    return effortOptions([['none', '关闭'], ['medium', '自动（模型判断）'], ['high', '开启（每次思考）']]);
  }
  if (/^api-inference\.modelscope\.(?:cn|ai)$/u.test(host)) {
    const modelId = model.replace(/:[^/]+$/u, '');
    if (/^qwen\/qwen3\.8-(?:27b|flash-next)$/u.test(modelId)) {
      return modelEffortOptions(settings, [['low', '低'], ['medium', '中'], ['xhigh', '高']]);
    }
    if (/^deepseek-ai\/deepseek-v4(?:\.1-flash(?:-1017)?|-flash-0731)$/u.test(modelId) ||
        /^(?:zhipuai|zai-org)\/glm-5\.3(?:-flash)?$/u.test(modelId)) {
      return modelEffortOptions(settings, [['low', '低'], ['high', '高'], ['max', '最大']]);
    }
    if (/^(?:zhipuai|zai-org)\/glm-5\.2$/u.test(modelId)) {
      return modelEffortOptions(settings, [['high', '高'], ['max', '最大']]);
    }
  }
  if (host === 'api.deepseek.com' && /^(?:deepseek-flash|deepseek-v4-pro)$/u.test(model)) {
    return effortOptions([['none', '关闭'], ['low', '低'], ['high', '高'], ['max', '最大']]);
  }
  if (host === 'dashscope.aliyuncs.com' && /^qwen3\.8-(?:max(?:-0902)?|flash|2\.4t-a95b|27b)$/u.test(model)) {
    return effortOptions([['none', '关闭'], ['low', '低'], ['medium', '中'], ['xhigh', '高']]);
  }
  if (host === 'dashscope.aliyuncs.com' && /^qwen3\.[567]-(?:plus|flash)(?:-\d{4}-\d{2}-\d{2})?$/u.test(model)) {
    return [defaultOption(),
      { id: 'off', name: '关闭', parameters: { enable_thinking: false } },
      { id: 'on', name: '开启（模型默认预算）', parameters: { enable_thinking: true } },
      ...[['low', '低（最多 1024 tokens）', 1024], ['medium', '中（最多 4096 tokens）', 4096], ['high', '高（最多 8192 tokens）', 8192]]
        .map(([id, name, budget]) => ({ id, name, parameters: { enable_thinking: true, thinking_budget: budget } }))];
  }
  if (host === 'api.siliconflow.cn' && /^(?:pro\/deepseek-ai\/deepseek-v4|deepseek-ai\/deepseek-v4-flash|pro\/zai-org\/glm-5\.2)$/u.test(model)) {
    return effortOptions([['high', '高'], ['max', '最大']]);
  }
  if (host) {
    const known = sharedThinkingOptions({ ...settings, model });
    if (known.length > 1) return known;
  }

  // Expose common OpenAI-compatible effort values without assuming model support.
  return [defaultOption(), ...genericEfforts
    .map(([value, label]) => ({ id: `effort:${value}`, name: `通用：${label}`, parameters: { reasoning_effort: value } }))];
}

export function thinkingNote(settings = {}) {
  const model = String(settings.model || '').trim().toLowerCase();
  let host = '';
  try { host = new URL(settings.apiBaseUrl).hostname; } catch { /* Address is still being edited. */ }
  if (/^(?:nex-agi\/)?nex-n2\.5-(?:mini|pro|max)(?::[^/]+)?$/u.test(model)) {
    return `Nex 提供关闭、自动和每次思考三种模式；${/^api-inference\.modelscope\.(?:cn|ai)$/u.test(host) ? '魔搭' : '服务商'}是否执行尚未实测。仅用于 Hint API。`;
  }
  if (/^api-inference\.modelscope\.(?:cn|ai)$/u.test(host)) return 'Hint 会发送所选参数；魔搭是否执行尚未实测。仅用于 Hint API。';
  const options = thinkingOptions(settings);
  return options.some(item => item.id.startsWith('effort:'))
    ? '通用选项发送 reasoning_effort；模型或服务商可能不支持。仅用于 Hint API。'
    : '按当前模型发送思考参数；是否生效取决于服务商。仅用于 Hint API。';
}

export function parseApiExtraBody(value) {
  const text = String(value ?? '').trim();
  if (!text) return {};
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('自定义请求参数不是有效的 JSON'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('自定义请求参数必须是 JSON 对象');
  return parsed;
}
