// Only generated local replay buffers cross this synchronous test boundary.
#include <node_api.h>
#include <stdint.h>

extern size_t render(const uint8_t *, size_t, uint8_t *, size_t);

static napi_value plan(napi_env env, napi_callback_info info) {
    napi_value args[2], result;
    size_t argc = 2, size, capacity;
    void *input, *output;
    if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok ||
        argc != 2 || napi_get_buffer_info(env, args[0], &input, &size) != napi_ok ||
        napi_get_buffer_info(env, args[1], &output, &capacity) != napi_ok ||
        size < 32 || !capacity || capacity > 64 * 1024 * 1024) {
        napi_throw_error(env, NULL, "Expected two replay buffers");
        return NULL;
    }
    size_t written = render(input, size, output, capacity);
    if (!written || written > capacity ||
        napi_create_uint32(env, (uint32_t)written, &result) != napi_ok) {
        napi_throw_error(env, NULL, "Replay failed");
        return NULL;
    }
    return result;
}

NAPI_MODULE_INIT() {
    napi_value fn;
    if (napi_create_function(env, "plan", NAPI_AUTO_LENGTH, plan, NULL, &fn) != napi_ok)
        return NULL;
    return fn;
}
