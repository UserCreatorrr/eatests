// Next lo llama una vez al arrancar. La condición tiene que envolver el
// import para que el código de Node no se empaquete para el edge.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { boot } = await import('./server/boot')
    boot()
  }
}
