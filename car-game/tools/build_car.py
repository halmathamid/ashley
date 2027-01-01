"""Champagne grand-tourer coupe inspired by the reference photos.

Original body, no manufacturer marks.
Blender: Z up, nose toward -Y. Preview renders use Workbench (CPU).
"""

import math
import os

import bmesh
import bpy
from mathutils import Vector

OUT_DIR = os.environ.get("CAR_OUT", "/tmp/car-preview")
GLB_PATH = os.environ.get(
    "CAR_GLB",
    os.path.join(os.path.dirname(__file__), "..", "public", "models", "coupe.glb"),
)

os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(os.path.dirname(os.path.abspath(GLB_PATH)), exist_ok=True)


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.cameras, bpy.data.lights, bpy.data.worlds):
        for item in list(coll):
            coll.remove(item)


def principled(name, color, metallic=0.0, roughness=0.45, coat=0.0, emission=None, strength=0.0, alpha=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = "BLEND"
        if "Transmission Weight" in bsdf.inputs:
            bsdf.inputs["Transmission Weight"].default_value = 0.9
    mat.diffuse_color = (*color, alpha)
    return mat


def mesh_object(name, bm, material):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if material:
        obj.data.materials.append(material)
    return obj


def select_only(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def apply_mods(obj):
    select_only(obj)
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)


def shade(obj, angle=math.radians(40)):
    select_only(obj)
    bpy.ops.object.shade_smooth()
    mesh = obj.data
    if hasattr(mesh, "use_auto_smooth"):
        mesh.use_auto_smooth = True
        mesh.auto_smooth_angle = angle
    # Blender 4.1+ sharp edges via modifier-less attribute; angle split if available.
    try:
        bpy.ops.object.shade_smooth_by_angle(angle=angle)
    except Exception:
        pass


def section(hw, z0, z_belt, z_top, top_hw):
    """Half profile mirrored into a closed ring. Squared flanks, defined shoulder."""
    half = [
        (0.00, z0),
        (hw * 0.55, z0),
        (hw * 0.88, z0 + 0.025),
        (hw * 0.98, z0 + 0.08),
        (hw, z0 + 0.16),
        (hw, z_belt - 0.06),
        (hw * 0.995, z_belt),
        (hw * 0.90, z_belt + (z_top - z_belt) * 0.28),
        (top_hw, z_top - 0.025),
        (top_hw * 0.45, z_top),
        (0.00, z_top + 0.004),
    ]
    ring = list(half)
    for x, z in reversed(half[1:-1]):
        ring.append((-x, z))
    return ring


def build_body(paint):
    # y, half-width, floor, belt, crown, crown half-width
    stations = [
        (2.28, 0.86, 0.22, 0.74, 0.86, 0.70),
        (2.08, 0.96, 0.18, 0.80, 0.92, 0.78),
        (1.84, 1.00, 0.16, 0.84, 0.98, 0.80),
        (1.58, 1.02, 0.15, 0.86, 1.08, 0.72),
        (1.28, 1.01, 0.15, 0.83, 1.16, 0.64),
        (0.92, 1.01, 0.15, 0.82, 1.22, 0.60),
        (0.52, 1.00, 0.15, 0.81, 1.24, 0.58),
        (0.16, 0.99, 0.15, 0.80, 1.20, 0.60),
        (-0.14, 0.99, 0.15, 0.79, 1.08, 0.68),
        (-0.42, 0.99, 0.15, 0.78, 0.92, 0.80),
        (-0.74, 1.00, 0.15, 0.78, 0.84, 0.86),
        (-1.08, 1.00, 0.15, 0.77, 0.78, 0.88),
        (-1.42, 1.01, 0.15, 0.76, 0.74, 0.88),
        (-1.76, 0.99, 0.16, 0.74, 0.70, 0.84),
        (-2.06, 0.95, 0.17, 0.70, 0.66, 0.78),
        (-2.28, 0.88, 0.19, 0.64, 0.60, 0.70),
        (-2.42, 0.74, 0.21, 0.58, 0.56, 0.56),
    ]

    bm = bmesh.new()
    rings = []
    for y, hw, z0, belt, top, top_hw in stations:
        ring = [bm.verts.new((x, y, z)) for x, z in section(hw, z0, belt, top, top_hw)]
        rings.append(ring)
    count = len(rings[0])
    for i in range(len(rings) - 1):
        for k in range(count):
            k2 = (k + 1) % count
            bm.faces.new((rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    body = mesh_object("Body", bm, paint)

    sub = body.modifiers.new("Sub", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    apply_mods(body)

    # Open the wheel wells.
    cutters = []
    for x in (-1.08, 1.08):
        for y in (-1.38, 1.40):
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=32,
                radius=0.395,
                depth=0.42,
                location=(x, y, 0.36),
                rotation=(0.0, math.pi / 2, 0.0),
            )
            cutters.append(bpy.context.active_object)
    for cutter in cutters:
        mod = body.modifiers.new("Well", "BOOLEAN")
        mod.operation = "DIFFERENCE"
        mod.solver = "FLOAT"
        mod.object = cutter
        apply_mods(body)
        bpy.data.objects.remove(cutter, do_unlink=True)

    shade(body, math.radians(35))
    return body


def cube(name, loc, dims, mat, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = dims
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.name = name
    if mat:
        obj.data.materials.append(mat)
    return obj


def cyl(name, loc, radius, depth, mat, rot=(0, 0, 0), verts=32):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    if mat:
        obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def parent_keep(child, parent):
    child.parent = parent
    child.matrix_parent_inverse = parent.matrix_world.inverted()


def build_wheel(name, loc, tire_mat, rim_mat, dark_mat):
    root = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(root)
    root.empty_display_size = 0.1

    side = 1 if loc[0] > 0 else -1
    parts = []
    tire = cyl(name + "_Tire", (0, 0, 0), 0.36, 0.26, tire_mat, rot=(0, math.pi / 2, 0), verts=40)
    wall_out = cyl(name + "_Wall", (side * 0.125, 0, 0), 0.34, 0.03, tire_mat, rot=(0, math.pi / 2, 0), verts=40)
    rim = cyl(name + "_Rim", (side * 0.145, 0, 0), 0.245, 0.03, rim_mat, rot=(0, math.pi / 2, 0), verts=36)
    barrel = cyl(name + "_Barrel", (side * 0.04, 0, 0), 0.22, 0.18, dark_mat, rot=(0, math.pi / 2, 0), verts=28)
    hub = cyl(name + "_Hub", (side * 0.165, 0, 0), 0.055, 0.04, dark_mat, rot=(0, math.pi / 2, 0), verts=16)
    parts.extend([tire, wall_out, rim, barrel, hub])

    for i in range(5):
        ang = -math.pi / 2 + i * math.tau / 5
        spoke = cube(
            f"{name}_Spoke{i}",
            (side * 0.162, 0, 0),
            (0.018, 0.062, 0.20),
            rim_mat,
        )
        # Long axis of the spoke is local Z. Rx(ang) sends +Z to (0, -sin, cos).
        spoke.rotation_euler = (ang, 0, 0)
        spoke.location = (
            side * 0.162,
            -math.sin(ang) * 0.11,
            math.cos(ang) * 0.11,
        )
        parts.append(spoke)

    # Move assembly to the axle, then parent.
    for part in parts:
        part.location.x += loc[0]
        part.location.y += loc[1]
        part.location.z += loc[2]
    root.location = loc
    bpy.context.view_layer.update()
    for part in parts:
        parent_keep(part, root)
    return root


def panel(name, corners, mat):
    bm = bmesh.new()
    verts = [bm.verts.new(c) for c in corners]
    bm.faces.new(verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_object(name, bm, mat)


def build_details(paint, glass, black, dark, lamp, tail, cabin):
    # Dark cabin so the glass reads as an interior.
    cube("Interior", (0.0, 0.42, 0.92), (1.20, 1.55, 0.36), cabin)

    # Glass follows the cabin.
    panel(
        "Glass_Windshield",
        [(-0.70, -0.46, 0.86), (0.70, -0.46, 0.86), (0.58, 0.04, 1.16), (-0.58, 0.04, 1.16)],
        glass,
    )
    panel(
        "Glass_Rear",
        [(-0.58, 1.48, 0.96), (0.58, 1.48, 0.96), (0.54, 1.16, 1.17), (-0.54, 1.16, 1.17)],
        glass,
    )
    panel(
        "Glass_Side_L",
        [(-0.78, 0.08, 0.92), (-0.78, 1.12, 0.96), (-0.64, 1.00, 1.16), (-0.64, 0.16, 1.16)],
        glass,
    )
    panel(
        "Glass_Side_R",
        [(0.78, 0.08, 0.92), (0.64, 0.16, 1.16), (0.64, 1.00, 1.16), (0.78, 1.12, 0.96)],
        glass,
    )

    # Front: tall dark intakes, slim lamps, low splitter. Kept inside the nose.
    cube("Grille", (0.0, -2.48, 0.40), (0.40, 0.04, 0.30), black)
    cube("Intake_L", (-0.52, -2.46, 0.38), (0.24, 0.04, 0.26), black)
    cube("Intake_R", (0.52, -2.46, 0.38), (0.24, 0.04, 0.26), black)
    cube("Light_L", (-0.46, -2.47, 0.58), (0.38, 0.025, 0.022), lamp)
    cube("Light_R", (0.46, -2.47, 0.58), (0.38, 0.025, 0.022), lamp)
    cube("Splitter", (0.0, -2.40, 0.20), (1.30, 0.10, 0.035), black)
    cube("LowerFront", (0.0, -2.44, 0.28), (1.15, 0.04, 0.08), black)

    # Rear lamps and diffuser.
    cube("Tail_L", (-0.50, 2.30, 0.86), (0.62, 0.03, 0.03), tail)
    cube("Tail_R", (0.50, 2.30, 0.86), (0.62, 0.03, 0.03), tail)
    cube("TailBridge", (0.0, 2.30, 0.86), (0.28, 0.03, 0.022), tail)
    cube("Diffuser", (0.0, 2.22, 0.28), (1.48, 0.14, 0.18), black)
    cube("RearValance", (0.0, 2.28, 0.46), (1.55, 0.06, 0.16), black)

    # Mirrors tucked to the doors.
    cube("Mirror_L", (-1.04, -0.18, 0.96), (0.12, 0.07, 0.045), paint)
    cube("Mirror_R", (1.04, -0.18, 0.96), (0.12, 0.07, 0.045), paint)

    # Door skins stay hidden while driving and swing open after a collision.
    for name, side in (("Door_L", -1), ("Door_R", 1)):
        door = cube(name, (side * 1.012, 0.50, 0.62), (0.025, 1.12, 0.38), paint)
        select_only(door)
        bpy.context.scene.cursor.location = (side * 1.012, -0.06, 0.62)
        bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
        door.select_set(False)
        door.hide_render = True
        door.hide_viewport = True


def add_camera(name, loc, target):
    data = bpy.data.cameras.new(name)
    data.lens = 55
    cam = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(cam)
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return cam


def render_views():
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "MATERIAL"
    scene.display.shading.show_shadows = True
    scene.render.resolution_x = 1100
    scene.render.resolution_y = 700
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("Preview")
    scene.world = world
    world.color = (0.55, 0.58, 0.62)

    bpy.ops.mesh.primitive_plane_add(size=16, location=(0, 0, 0))
    ground = bpy.context.active_object
    ground.name = "Ground"
    ground.data.materials.append(principled("Ground", (0.25, 0.25, 0.26), roughness=0.6))

    views = {
        "front": ((3.6, -5.4, 1.35), (0.0, -0.3, 0.55)),
        "rear": ((-3.8, 5.2, 1.55), (0.0, 0.4, 0.6)),
        "side": ((6.2, 0.1, 1.05), (0.0, 0.0, 0.55)),
    }
    for name, (loc, target) in views.items():
        cam = add_camera("Cam_" + name, loc, target)
        scene.camera = cam
        scene.render.filepath = os.path.join(OUT_DIR, f"car_{name}.png")
        bpy.ops.render.render(write_still=True)
        print("RENDERED", name)


def export_glb(path):
    for obj in list(bpy.data.objects):
        if obj.name == "Ground" or obj.type in {"LIGHT", "CAMERA"}:
            bpy.data.objects.remove(obj, do_unlink=True)
    for obj in bpy.data.objects:
        obj.hide_viewport = False
        obj.hide_render = False
        obj.hide_set(False)
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(path),
        export_format="GLB",
        export_apply=True,
        export_yup=True,
    )


def main():
    clear_scene()
    paint = principled("Paint", (0.74, 0.71, 0.64), metallic=0.85, roughness=0.28, coat=1.0)
    glass = principled("Glass", (0.03, 0.035, 0.04), roughness=0.05, alpha=0.55)
    black = principled("BlackTrim", (0.015, 0.015, 0.018), roughness=0.4)
    dark = principled("DarkMetal", (0.06, 0.06, 0.065), metallic=0.7, roughness=0.3)
    tire = principled("Tire", (0.02, 0.02, 0.02), roughness=0.7)
    rim = principled("Rim", (0.62, 0.63, 0.65), metallic=0.9, roughness=0.22)
    lamp = principled("LampWhite", (0.85, 0.9, 1.0), roughness=0.2, emission=(0.8, 0.9, 1.0), strength=4)
    tail = principled("LampRed", (0.55, 0.03, 0.02), roughness=0.25, emission=(1.0, 0.04, 0.02), strength=3)
    cabin = principled("Cabin", (0.025, 0.025, 0.03), roughness=0.75)

    build_body(paint)
    build_details(paint, glass, black, dark, lamp, tail, cabin)
    build_wheel("Wheel_FL", (-0.86, -1.38, 0.36), tire, rim, dark)
    build_wheel("Wheel_FR", (0.86, -1.38, 0.36), tire, rim, dark)
    build_wheel("Wheel_RL", (-0.86, 1.40, 0.36), tire, rim, dark)
    build_wheel("Wheel_RR", (0.86, 1.40, 0.36), tire, rim, dark)

    render_views()
    export_glb(GLB_PATH)
    print("WROTE", os.path.abspath(GLB_PATH))


if __name__ == "__main__":
    main()
