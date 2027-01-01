"""Simple articulated driver for the collision scene. Meters, Z up, facing -Y."""

import math
import os

import bpy

GLB_PATH = os.environ.get(
    "DRIVER_GLB",
    os.path.join(os.path.dirname(__file__), "..", "public", "models", "driver.glb"),
)
os.makedirs(os.path.dirname(os.path.abspath(GLB_PATH)), exist_ok=True)


def clear():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)


def mat(name, color, rough=0.6):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = rough
    m.diffuse_color = (*color, 1)
    return m


def empty(name, loc, parent=None):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.empty_display_size = 0.05
    if parent:
        obj.parent = parent
    return obj


def limb(name, loc, dims, material, parent):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0))
    obj = bpy.context.active_object
    obj.name = name
    obj.data.name = name
    obj.scale = dims
    bpy.ops.object.transform_apply(scale=True)
    obj.data.materials.append(material)
    obj.parent = parent
    obj.location = loc
    return obj


def main():
    clear()
    skin = mat("Skin", (0.62, 0.45, 0.34), 0.55)
    jacket = mat("Jacket", (0.12, 0.13, 0.15), 0.62)
    pants = mat("Pants", (0.08, 0.09, 0.11), 0.7)
    shoe = mat("Shoe", (0.04, 0.04, 0.045), 0.5)
    hair = mat("Hair", (0.05, 0.04, 0.035), 0.7)

    root = empty("Driver", (0, 0, 0))
    hips = empty("Hips", (0, 0, 0.92), root)
    limb("Pelvis", (0, 0, 0), (0.32, 0.20, 0.16), pants, hips)
    torso = empty("Torso", (0, 0, 0.12), hips)
    limb("Chest", (0, 0, 0.22), (0.36, 0.22, 0.42), jacket, torso)
    head = empty("Head", (0, 0, 0.50), torso)
    limb("Skull", (0, 0, 0.12), (0.20, 0.22, 0.24), skin, head)
    limb("HairCap", (0, 0.01, 0.22), (0.21, 0.23, 0.10), hair, head)

    for side, tag in ((-1, "L"), (1, "R")):
        arm = empty("Arm" + tag, (side * 0.22, 0, 0.40), torso)
        limb("UpperArm" + tag, (0, 0, -0.16), (0.10, 0.10, 0.30), jacket, arm)
        fore = empty("Fore" + tag, (0, 0, -0.32), arm)
        limb("LowerArm" + tag, (0, 0, -0.14), (0.08, 0.08, 0.26), jacket, fore)
        limb("Hand" + tag, (0, 0, -0.30), (0.07, 0.05, 0.08), skin, fore)

        leg = empty("Leg" + tag, (side * 0.10, 0, -0.06), hips)
        limb("Thigh" + tag, (0, 0, -0.20), (0.12, 0.13, 0.38), pants, leg)
        shin = empty("Shin" + tag, (0, 0, -0.40), leg)
        limb("Calf" + tag, (0, 0, -0.18), (0.10, 0.11, 0.34), pants, shin)
        limb("Foot" + tag, (0, -0.06, -0.38), (0.10, 0.22, 0.08), shoe, shin)

    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(GLB_PATH),
        export_format="GLB",
        export_apply=True,
        export_yup=True,
    )
    print("WROTE", os.path.abspath(GLB_PATH))


if __name__ == "__main__":
    main()
