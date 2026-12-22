export default {
  output: "standalone",
  poweredByHeader: false,
  async rewrites() {
    const origin = process.env.API_ORIGIN ?? "http://127.0.0.1:8000";
    return [{ source: "/health/ready", destination: origin + "/health/ready" }];
  },
};
