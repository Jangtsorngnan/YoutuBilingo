// Generated from extension/shared/api-request.js; edit the shared source.
// Shared OpenAI-compatible request core.
import {thinkingOptions} from './api-thinking.js';
export function apiEndpoint(baseUrl, { allowQuery = true } = {}) {
  const url = new URL(baseUrl);
  if (!/^https?:$/.test(url.protocol)) throw new Error("API 地址必须是 http 或 https");
  if (url.username || url.password || (!allowQuery && url.search) || url.hash) throw new Error("API 地址不能包含账号、参数或锚点");
  let pathname = url.pathname.replace(/\/+$/, "");
  if (!pathname.endsWith("/chat/completions")) {
    pathname += "/chat/completions";
  }
  url.pathname = pathname;
  return url.toString();
}

function checkFinishReason(reason){
  if(reason==='length')throw new Error('API 输出达到模型长度上限，回复未完成；已收到内容保留，请减小批次后重试。');
  if(reason==='content_filter')throw new Error('API 内容过滤导致回复未完成；已收到内容保留，请检查正文。');
}

async function readStreamedCompletion(response, onChunk, onDiagnostic) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("API 返回了空的流式响应");
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let completed=false;
  const consume = (event) => {
    const data = event.split(/\r?\n/u).filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart()).join("\n");
    if(data==='[DONE]'){completed=true;return;}
    if (!data) return;
    let payload;
    try { payload = JSON.parse(data); } catch { return; }
    const failure=Array.isArray(payload)?payload.find(item=>item?.error)?.error:payload.error;
    if (failure) {
      const error=new Error(`API 流式回复错误：${failure.message || JSON.stringify(failure)}`);
      if(Number.isFinite(Number(failure.code)))error.status=Number(failure.code);
      throw error;
    }
    if (payload?.choices?.[0]?.finish_reason) onDiagnostic?.({ type: "completion", finishReason: payload.choices[0].finish_reason });
    const delta = payload?.choices?.[0]?.delta;
    const contentDelta = typeof delta?.content === "string" ? delta.content : "";
    const reasoningDelta = typeof delta?.reasoning_content === "string" ? delta.reasoning_content : "";
    content += contentDelta;
    if (contentDelta || reasoningDelta) onChunk?.({ contentDelta, reasoningDelta });
    const reason=payload?.choices?.[0]?.finish_reason;
    if(reason){checkFinishReason(reason);completed=true;}
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary;
    while ((boundary = /\r?\n\r?\n/u.exec(buffer))) {
      consume(buffer.slice(0, boundary.index));
      buffer = buffer.slice(boundary.index + boundary[0].length);
      if(completed)break;
    }
    if(completed){await reader.cancel().catch(()=>{});break;}
  }
  buffer += decoder.decode();
  if (!completed&&buffer.trim()) consume(buffer);
  if (!content.trim()) throw new Error("API 未返回译文");
  return content;
}

export async function requestCompletion(prompt, settings, signal, { fetchImpl = fetch, onChunk, onDiagnostic, bodyParameters = {}, allowAnonymous = true, allowQuery = true } = {}) {
  const apiKey = String(settings.apiKey ?? "").trim();
  if (!apiKey && !allowAnonymous) throw new Error("请先在设置中填写 API 密钥");
  if (!settings.model.trim()) throw new Error("请先填写模型名称");
  const endpoint = apiEndpoint(settings.apiBaseUrl, { allowQuery });
  const timeout = new AbortController();
  const timeoutSeconds = Number(settings.requestTimeoutSeconds) > 0 ? Number(settings.requestTimeoutSeconds) : 300;
  const startedAt = Date.now();
  let phase = "waiting-response", timedOut = false, receivedToken = false,partialContent='',partialReasoning='';
  let timer;
  const scheduleTimeout = remaining => {
    const delay = Math.min(remaining, 2147483647);
    return setTimeout(() => {
      if (remaining > delay) timer = scheduleTimeout(remaining - delay);
      else { timedOut = true; timeout.abort(new Error("API 请求超时")); }
    }, delay);
  };
  timer = scheduleTimeout(timeoutSeconds * 1000);
  const chunkReceived = chunk => {
    partialContent+=chunk.contentDelta||'';partialReasoning+=chunk.reasoningDelta||'';
    if (!receivedToken && (chunk.contentDelta || chunk.reasoningDelta)) {
      receivedToken = true;
      onDiagnostic?.({ type: "first-token", firstTokenMs: Date.now() - startedAt,
        phase: chunk.contentDelta ? "translation" : "reasoning" });
    }
    onChunk?.(chunk);
  };
  const forwardAbort = () => timeout.abort(signal?.reason);
  if (signal?.aborted) forwardAbort();
  else signal?.addEventListener("abort", forwardAbort, { once: true });
  try {
    onDiagnostic?.({ type: "request", timeoutSeconds, phase });
    const send = (stream) => fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
      },
      body: JSON.stringify({
        model: settings.model.trim(),
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
        ...(thinkingOptions(settings).find(item=>item.id===settings.thinkingMode)?.parameters||{}),
        ...bodyParameters,
        stream
      }),
      signal: timeout.signal
    });
    let response = await send(true);
    onDiagnostic?.({ type: "response", status: response.status, contentType: response.headers?.get?.("content-type"), elapsedMs: Date.now() - startedAt });
    phase = "reading-response";
    if (!response.ok) {
      const body = await response.text();
      if ([400, 422, 501].includes(response.status) && /stream|sse|流式/iu.test(body)) {
        phase = "waiting-response";
        onDiagnostic?.({ type: "stream-fallback", status: response.status });
        response = await send(false);
        phase = "reading-response";
        onDiagnostic?.({ type: "response", status: response.status, contentType: response.headers?.get?.("content-type"), elapsedMs: Date.now() - startedAt });
      } else {
        const error = new Error(`API 请求失败 (${response.status})：${body}`);
        error.status = response.status;
        throw error;
      }
    }
    if (!response.ok) {
      const body = await response.text();
      const error = new Error(`API 请求失败 (${response.status})：${body}`);
      error.status = response.status;
      throw error;
    }
    if (response.headers?.get?.("content-type")?.includes("text/event-stream")) {
      return await readStreamedCompletion(response, chunkReceived, onDiagnostic);
    }
    const payload = await response.json();
    const failure=Array.isArray(payload)?payload.find(item=>item?.error)?.error:payload.error;
    if(failure){
      const error=new Error(`API 回复错误：${failure.message||JSON.stringify(failure)}`);
      if(Number.isFinite(Number(failure.code)))error.status=Number(failure.code);
      throw error;
    }
    onDiagnostic?.({ type: "completion", finishReason: payload?.choices?.[0]?.finish_reason });
    const content = payload?.choices?.[0]?.message?.content;
    chunkReceived({ contentDelta: typeof content==='string'?content:'', reasoningDelta: payload?.choices?.[0]?.message?.reasoning_content ?? "" });
    checkFinishReason(payload?.choices?.[0]?.finish_reason);
    if (typeof content !== "string" || !content.trim()) throw new Error("API 未返回译文");
    return content;
  } catch (error) {
    if (timedOut) {
      error = new Error(`API 请求超时（${timeoutSeconds} 秒，${phase === "waiting-response" ? "尚未收到接口响应" : "读取回复未完成"}）；可延长超时或减小批次`);
      error.code = "API_TIMEOUT";
    }
    if(!signal?.aborted&&!timedOut)error.code='API_REQUEST_FAILED';
    error.partialContent=partialContent;
    error.receivedReasoning=Boolean(partialReasoning);
    if(!timeout.signal.aborted)timeout.abort(error);
    onDiagnostic?.({ type: "request-error", phase, error: error.message || String(error), status: error.status, elapsedMs: Date.now() - startedAt });
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forwardAbort);
  }
}

