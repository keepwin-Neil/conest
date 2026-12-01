import {ModelCallError, rejectionCode} from './model-outcome.mjs';
export function modelBase(base) {
  const u = new URL(base);
  if (u.username || u.password || u.search || u.hash) throw new Error('模型地址不能包含密码或查询参数');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))
    throw new Error('远程模型请使用 HTTPS');
  u.pathname = u.pathname
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/, '')
    .replace(/\/+$/, '');
  return u.href.replace(/\/$/, '');
}
export function modelEndpoint(base) {
  return modelBase(base) + '/chat/completions';
}
export async function listModels({baseUrl, key = '', timeoutMs = 15000, fetchImpl = fetch} = {}) {
  let root;
  try {
    root = modelBase(baseUrl);
  } catch (error) {
    throw error instanceof Error ? error : new Error('接口地址无效，请填写服务商提供的 OpenAI 兼容地址');
  }
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(root + '/models', {
      method: 'GET',
      signal: controller.signal,
      redirect: 'error',
      headers: {Accept: 'application/json', ...(key ? {Authorization: 'Bearer ' + key} : {})},
    });
    if (!response.ok)
      throw new Error(
        response.status === 401 || response.status === 403
          ? '服务商认证失败，请检查 API 密钥'
          : response.status === 404
            ? '这个服务商没有提供模型列表接口，请手动填写模型名'
            : '服务商返回错误（' + response.status + '），未能读取模型列表'
      );
    const raw = await response.text();
    if (raw.length > 1024 * 1024) throw new Error('服务商返回的模型列表过大');
    let value;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Error('服务商返回的模型列表格式无效');
    }
    const rows = Array.isArray(value?.data) ? value.data : Array.isArray(value) ? value : [];
    const models = [
      ...new Set(
        rows
          .map(row => (typeof row === 'string' ? row : row?.id))
          .filter(id => typeof id === 'string' && id.length > 0 && id.length <= 160)
      ),
    ].slice(0, 200);
    if (!models.length) throw new Error('服务商没有返回可用模型，请手动填写模型名');
    return models;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('读取模型列表超时，请检查网络或手动填写模型名');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
export const temperaturePresets = Object.freeze({steady: 0.7, natural: 0.9, lively: 1.15});

export function modelPayload(config, messages) {
  const visual = messages.some(
    message => Array.isArray(message.content) && message.content.some(part => part.type === 'image_url')
  );
  const model = visual && config.visionModel ? config.visionModel : config.model;
  const temperature = Object.hasOwn(temperaturePresets, config.temperaturePreset)
    ? temperaturePresets[config.temperaturePreset]
    : config.temperature;
  return {
    model,
    messages,
    max_tokens: config.maxOutputTokens || 1200,
    stream: false,
    ...(temperature == null ? {} : {temperature}),
  };
}

export async function complete({config, key, messages, signal, beforeSubmit, beforeSerialize, fetchImpl = fetch}) {
  let endpoint, body, requestedModel;
  try {
    if (!config?.baseUrl || !config?.model) throw new Error('请先在设置里配置模型');
    endpoint = modelEndpoint(config.baseUrl);
    if (beforeSerialize) await beforeSerialize();
    if (signal?.aborted) throw Error('cancelled');
    const payload = modelPayload(config, messages);
    requestedModel = payload.model;
    body = JSON.stringify(payload);
  } catch {
    throw new ModelCallError('LOCAL_NOT_SUBMITTED', '模型请求在提交前未通过本地检查');
  }
  if (signal?.aborted) throw new ModelCallError('LOCAL_NOT_SUBMITTED', '本轮已停止，尚未提交模型请求');
  try {
    if (beforeSubmit && beforeSubmit() !== true) throw new Error('gate');
  } catch {
    throw new ModelCallError('LOCAL_NOT_SUBMITTED', '模型提交前的来源、权限或停止核对未通过');
  }
  const controller = new AbortController(),
    abort = () => controller.abort();
  signal?.addEventListener('abort', abort, {once: true});
  const timer = setTimeout(abort, config.timeoutMs || 60000);
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      signal: controller.signal,
      redirect: 'error',
      headers: {'Content-Type': 'application/json', ...(key ? {Authorization: 'Bearer ' + key} : {})},
      body,
    });
    if (!response.ok)
      throw new ModelCallError(
        rejectionCode(response.status),
        response.status === 401 || response.status === 403
          ? '模型认证失败，请检查密钥'
          : response.status === 429
            ? '模型额度或频率受限，请稍后再试'
            : '模型服务返回错误（' + response.status + '），操作结果需核对'
      );
    const raw = await response.text();
    if (raw.length > 2 * 1024 * 1024) throw new ModelCallError('MODEL_RESPONSE_INVALID', '模型回复过大');
    let value;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new ModelCallError('MODEL_RESPONSE_INVALID', '模型响应格式无效，未解析响应正文');
    }
    if (!value || typeof value !== 'object')
      throw new ModelCallError('MODEL_RESPONSE_INVALID', '模型响应格式无效，未解析响应正文');
    const content = value.choices?.[0]?.message?.content,
      answer = Array.isArray(content) ? content.map(p => p?.text || '').join('') : String(content || '');
    if (!answer.trim()) throw new ModelCallError('MODEL_RESPONSE_INVALID', '模型没有返回可显示的文字');
    if (key && answer.includes(key))
      throw new ModelCallError('MODEL_RESPONSE_BLOCKED', '模型响应包含凭证，已阻止显示和发送');
    return {
      answer: answer.slice(0, 20000),
      usage: value.usage,
      reportedModel: typeof value.model === 'string' ? value.model.slice(0, 120) : null,
      requestedModel,
    };
  } catch (error) {
    if (error instanceof ModelCallError) throw error;
    if (controller.signal.aborted)
      throw new ModelCallError(
        signal?.aborted ? 'MODEL_CANCELLED_UNKNOWN' : 'MODEL_TIMEOUT_UNKNOWN',
        signal?.aborted ? '本轮已停止，外部结果尚未确认' : '模型回复超时，用量暂无法确认'
      );
    throw new ModelCallError('MODEL_TRANSPORT_UNKNOWN', '模型连接中断或无法取得响应，外部结果尚未确认');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
