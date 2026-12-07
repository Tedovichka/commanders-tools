// Which flags of headless Chromium give WebGL2 and WebGPU on the GPU of this machine, not in software.
//   node gpu-probe.mjs
import { chromium } from 'playwright';

// With the NVIDIA driver, the distrobox needs /etc/vulkan/icd.d/nvidia_debian.json there (library_path without the
// path of the host), see README.md.
const variants = {
  default: ['--enable-unsafe-webgpu'],
  'vulkan': ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface'],
  'vulkan-webgpu': ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan,WebGPUService', '--disable-vulkan-surface', '--use-webgpu-adapter=default'],
};

for (const [name, args] of Object.entries(variants)) {
  const browser = await chromium.launch({ channel: 'chromium', headless: true, args });
  const page = await browser.newPage();
  // WebGPU only in a secure context.
  await page.route('https://probe.test/', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>probe</title>' }));
  await page.goto('https://probe.test/');
  const result = await page.evaluate(async () => {
    const out = {};
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      out.webgl2 = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    } else {
      out.webgl2 = 'none';
    }
    if (navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      out.webgpu = adapter ? `${adapter.info?.vendor} ${adapter.info?.architecture} ${adapter.info?.description || ''}`.trim() : 'no adapter';
    } else {
      out.webgpu = 'no navigator.gpu';
    }
    return out;
  });
  console.log(`${name}: webgl2 = ${result.webgl2}; webgpu = ${result.webgpu}`);
  await browser.close();
}
