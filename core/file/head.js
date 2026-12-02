export default (app) => {
  app.on("start", () => {
    app.file.on("head", ({ id, type }) => {
      if (!id) return;
      app.file.event("response", { id, type, headers: {}, data: "", closed: true });

      return {};
    });
  });
};
